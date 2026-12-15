package nitroui.brownfield.development

import android.app.Application
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RestrictTo
import com.margelo.nitro.dev.DevSession
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import nitroui.brownfield.development.DevelopmentServerSource.Origin
import nitroui.brownfield.development.DevelopmentServerSource.Resolution
import java.util.concurrent.Executors
import nitroui.brownfield.BootPolicy
import nitroui.brownfield.BrownfieldLog
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.BootReport
import nitroui.brownfield.BundleSource
import nitroui.brownfield.Development
import nitroui.brownfield.LoadedContent
import nitroui.brownfield.RuntimeState

/**
 * Development loading of the library (delivery map, section 9), the counterpart of the iOS core's
 * `Development.swift`. Compiled only into Debug source builds and the dev variant of the artifact.
 *
 * ```
 * configure ─ no server ─────────────────────────────► the app's bundle at once (no network, no wait)
 *           └ server ─► probing ─ no answer (≤ 2 s)   ► unreachable: the app's bundle + notice with the cause
 *                               └ answers ─► connecting ─ scripts ready ► connected: scripts, eager boot, indicator
 *                                                       └ no answer ────► unreachable
 * unreachable ─ Retry ─► probing
 * connected ─ dev client Reload ─► download again ─► the runtime restarts from the new scripts
 *                                  └ no answer ────► unreachable
 * ```
 *
 * The server comes from, in this order: the one-line pairing file `files/dev-server` in the app's data (the
 * advanced flow writes it with `run-as`), then the URL `nuib package --variant dev` recorded in the AAR's asset
 * `nitro-ui-brownfield/dev-server`. `off` in the pairing file means no server; an empty or missing file falls
 * through. Both are read at every `configure`, so a later `configure` follows a pairing written meanwhile.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object DevelopmentLoader : Development {
  /** Where the pairing is stored, relative to `Context.filesDir`. */
  const val PAIRING_FILE = "dev-server"
  private const val CLIENT_TIMEOUT_MS = 8_000
  private const val APP_TIMEOUT_MS = 60_000

  private val main = Handler(Looper.getMainLooper())
  private val probes = Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "nuib-dev-probe-wait").apply { isDaemon = true } }
  private val downloads = Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "nuib-dev-download").apply { isDaemon = true } }

  /** What `configure` asked for: the app's bundle and policy, the fallback when the server does not answer. */
  private class Request(val application: Application, val bundle: BundleSource, val policy: BootPolicy)

  sealed interface State {
    data object NotPaired : State

    /** The short check before loading. Shows nothing, so an app without a server never flashes an indicator. */
    data class Probing(val server: String) : State

    data class Connecting(val server: String) : State

    data class Connected(val server: String) : State

    data class Unreachable(val server: String, val cause: String) : State
  }

  var state: State = State.NotPaired
    private set

  private var request: Request? = null
  /** Each download gets a number; a result that arrives after a newer request started is dropped. */
  private var generation = 0
  private var listening = false

  override fun configure(application: Application, bundle: BundleSource, bootPolicy: BootPolicy): Boolean {
    DevelopmentOverlay.install(application)
    val server =
      when (val resolution = DevelopmentServerSource.resolve(pairing(application), recorded(application))) {
        Resolution.None -> {
          BrownfieldLog.i("[brownfield] dev: no dev server; using the app's bundle")
          request = null
          generation++
          enter(State.NotPaired)
          return false
        }
        is Resolution.Invalid -> {
          val where = if (resolution.origin == Origin.PAIRING_FILE) "the pairing in files/$PAIRING_FILE" else "the recorded dev server in assets/${DevelopmentServerSource.RECORDED_ASSET}"
          BrownfieldLog.w("[brownfield] dev: $where (\"${resolution.text}\") is not an http URL; using the app's bundle")
          request = null
          generation++
          enter(State.Unreachable(resolution.text, "$where is not an http URL"))
          return false
        }
        is Resolution.Server -> resolution.also { BrownfieldLog.i("[brownfield] dev: dev server ${it.url} (from the ${it.origin.name.lowercase().replace('_', ' ')})") }.url
      }
    request = Request(application, bundle, bootPolicy)
    probe(server)
    return true
  }

  override fun reload(): Boolean {
    val current = state
    val server =
      when (current) {
        is State.Connected -> current.server
        is State.Connecting, is State.Probing -> return true
        else -> return false
      }
    BrownfieldLog.i("[brownfield] dev: the dev client asked to reload the runtime")
    connect(server, reload = true)
    return true
  }

  /** The notice's Retry. */
  fun retry() {
    val current = state as? State.Unreachable ?: return
    val server = parse(current.server) ?: return
    if (request == null) return
    probe(server)
  }

  /** The notice's Dismiss: the app keeps its embedded content. */
  fun dismiss() {
    DevelopmentOverlay.hideNotice()
  }

  /** The short check: when the server answers, the loader as before; otherwise the app's bundle at once. */
  private fun probe(server: String) {
    val pending = checkNotNull(request)
    val number = ++generation
    enter(State.Probing(server))
    val started = System.nanoTime()
    probes.execute {
      val outcome = DevelopmentProbe.check(server)
      val milliseconds = (System.nanoTime() - started) / 1_000_000
      main.post {
        if (number != generation) return@post
        when (outcome) {
          DevelopmentProbe.Outcome.Answered -> {
            BrownfieldLog.i("[brownfield] dev: $server answered the probe in $milliseconds ms")
            connect(server, reload = false)
          }
          is DevelopmentProbe.Outcome.NoAnswer -> {
            BrownfieldLog.i("[brownfield] dev: $server did not answer the probe in $milliseconds ms")
            fallBack(server, pending, outcome.cause, reload = false)
          }
        }
      }
    }
  }

  private fun connect(server: String, reload: Boolean) {
    val pending = checkNotNull(request)
    val number = ++generation
    enter(State.Connecting(server))
    val directory = pending.application.cacheDir.resolve("nitro-ui-brownfield-dev").also { it.mkdirs() }
    downloads.execute {
      val result = runCatching { download(pending.application, server, directory) }
      main.post { if (number == generation) finish(server, pending, result, reload) }
    }
  }

  private fun finish(server: String, pending: Request, result: Result<List<BundleSource.Script>>, reload: Boolean) {
    result.fold(
      { scripts ->
        BrownfieldLog.i("[brownfield] dev: connected to $server; booting from its scripts")
        listen()
        enter(State.Connected(server))
        // The dev client reads the selected server when it starts; Fast Refresh needs to know the app chunk ran.
        DevSession.prepare(server, fromCache = false)
        BrownfieldRuntime.applyConfiguration(pending.application, BundleSource.Scripts(scripts), BootPolicy.EAGER, LoadedContent.DevelopmentServer(server))
      },
      { error -> fallBack(server, pending, DevelopmentProbe.describe(error), reload) },
    )
  }

  private fun fallBack(server: String, pending: Request, cause: String, reload: Boolean) {
    BrownfieldLog.w("[brownfield] dev: $server did not answer ($cause); using the app's bundle")
    enter(State.Unreachable(server, cause))
    // On a reload the runtime still runs the old scripts: replace them with the app's bundle too, so what shows
    // matches the notice.
    BrownfieldRuntime.applyConfiguration(
      pending.application,
      pending.bundle,
      if (reload) BootPolicy.EAGER else pending.policy,
      LoadedContent.EmbeddedAfterServerFailure(server),
    )
  }

  /** After a boot from the dev server's scripts, tells the dev client that the app chunk ran. */
  private fun listen() {
    if (listening) return
    listening = true
    BrownfieldRuntime.addListener(
      object : BrownfieldRuntimeListener {
        override fun onBootFinished(report: BootReport) {
          if (state !is State.Connected) return
          if (BrownfieldRuntime.state == RuntimeState.Ready) {
            DevSession.markAppLoaded()
            BrownfieldLog.i("[brownfield] dev: runtime booted from the dev server's scripts: ready")
          } else {
            BrownfieldLog.w("[brownfield] dev: the dev server's scripts failed to boot: ${BrownfieldRuntime.state}")
          }
        }
      }
    )
  }

  private fun enter(next: State) {
    state = next
    when (next) {
      State.NotPaired, is State.Probing -> DevelopmentOverlay.clear()
      is State.Connecting -> DevelopmentOverlay.showConnecting(display(next.server))
      is State.Connected -> DevelopmentOverlay.showIndicator(display(next.server))
      is State.Unreachable -> DevelopmentOverlay.showNotice(display(next.server), next.cause)
    }
  }

  /** The pairing file's text, or null when there is none. */
  private fun pairing(application: Application): String? {
    val file = application.filesDir.resolve(PAIRING_FILE)
    return if (file.isFile) file.readText() else null
  }

  /** The URL the dev AAR recorded, or null: a source build and the release AAR carry none. */
  private fun recorded(application: Application): String? =
    try {
      application.assets.open(DevelopmentServerSource.RECORDED_ASSET).bufferedReader().use { it.readText() }
    } catch (_: IOException) {
      null
    }

  private fun parse(value: String): String? {
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    if ((uri.scheme != "http" && uri.scheme != "https") || uri.host.isNullOrEmpty()) return null
    return value.trimEnd('/')
  }

  /** `host:port` for the indicator. */
  private fun display(server: String): String {
    val uri = runCatching { URI(server) }.getOrNull() ?: return server
    return if (uri.port == -1) uri.host ?: server else "${uri.host}:${uri.port}"
  }

  /**
   * Downloads the dev client and the app chunk into fixed files, replaced by rename, so a reload replaces their
   * contents. The runtime evaluates private copies of them, so a later download never changes a live runtime.
   */
  private fun download(application: Application, server: String, directory: File): List<BundleSource.Script> {
    val client = directory.resolve("client.js")
    val app = directory.resolve("app.js")
    // The client's first line starts with the library's own statement: which app and device this is.
    val identity = DevelopmentServerSource.identityScript(application.packageName, "${Build.MANUFACTURER} ${Build.MODEL}")
    fetch(URL("$server/client.js"), client, CLIENT_TIMEOUT_MS, prefix = identity)
    fetch(URL("$server/app.js?platform=android"), app, APP_TIMEOUT_MS)
    return listOf(BundleSource.Script(client, "$server/client.js"), BundleSource.Script(app, "$server/app.js"))
  }

  private fun fetch(url: URL, file: File, timeout: Int, prefix: String = "") {
    val connection = url.openConnection() as HttpURLConnection
    connection.connectTimeout = timeout
    connection.readTimeout = timeout
    try {
      val status = connection.responseCode
      if (status == HttpURLConnection.HTTP_INTERNAL_ERROR) {
        // The dev server answers a failed build with HTTP 500 and a JSON description (title, message).
        val body = connection.errorStream?.use { it.readBytes().toString(Charsets.UTF_8) }.orEmpty()
        val title = runCatching { org.json.JSONObject(body).getString("title") }.getOrNull()
        throw IOException("the app failed to build${if (title != null) ": $title" else ""}")
      }
      if (status != HttpURLConnection.HTTP_OK) throw IOException("${url.path} returned HTTP $status")
      val temporary = File.createTempFile(file.name, ".tmp", file.parentFile)
      try {
        connection.inputStream.use { input ->
          temporary.outputStream().use { output ->
            output.write(prefix.toByteArray())
            input.copyTo(output)
          }
        }
        if (!temporary.renameTo(file)) throw IOException("could not replace ${file.absolutePath}")
      } finally {
        temporary.delete()
      }
    } finally {
      connection.disconnect()
    }
  }

}
