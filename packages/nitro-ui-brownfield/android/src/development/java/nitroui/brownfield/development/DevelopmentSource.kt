package nitroui.brownfield.development

import androidx.annotation.RestrictTo
import java.net.URI

/**
 * Where a development build finds its dev server: the pairing file first, then the URL
 * `nuib package --variant dev` recorded in the AAR. Dependency-free, so it can be tested on its own.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object DevelopmentServerSource {
  /** The one-line asset the dev AAR records the dev server URL in, beside `nitro-ui-brownfield/variant`. */
  const val RECORDED_ASSET = "nitro-ui-brownfield/dev-server"

  enum class Origin {
    /** `files/dev-server` in the app's data, written from outside the app (the advanced flow). */
    PAIRING_FILE,
    /** [RECORDED_ASSET]. */
    RECORDED,
  }

  sealed interface Resolution {
    /** No server: the app's bundle at once. */
    data object None : Resolution

    /** [url] without a trailing slash. */
    data class Server(val url: String, val origin: Origin) : Resolution

    /** Something is stored, but it is not an http(s) URL with a host. The search stops there, with a notice. */
    data class Invalid(val text: String, val origin: Origin) : Resolution
  }

  /** The first source that holds a value wins; an empty one falls through; `off` means no server. */
  fun resolve(pairingFile: String?, recorded: String?): Resolution {
    for ((text, origin) in listOf(pairingFile to Origin.PAIRING_FILE, recorded to Origin.RECORDED)) {
      val value = text?.trim().orEmpty()
      if (value.isEmpty()) continue
      if (value == "off") return Resolution.None
      val uri = runCatching { URI(value) }.getOrNull()
      if (uri == null || (uri.scheme != "http" && uri.scheme != "https") || uri.host.isNullOrEmpty()) {
        return Resolution.Invalid(value, origin)
      }
      return Resolution.Server(value.trimEnd('/'), origin)
    }
    return Resolution.None
  }

  /**
   * A statement put at the start of the dev client's script, on its first line so the client's line numbers stay: it
   * tells the client which app and device this is, so the dev server can list it.
   */
  fun identityScript(app: String, device: String): String =
    "globalThis.__nitroUIDevIdentity = {\"app\":${json(app)},\"device\":${json(device)}}; "

  private fun json(text: String): String =
    buildString {
      append('"')
      for (character in text) {
        when (character) {
          '"' -> append("\\\"")
          '\\' -> append("\\\\")
          '\n' -> append("\\n")
          '\r' -> append("\\r")
          '\t' -> append("\\t")
          else -> if (character < ' ' || character == ' ' || character == ' ') append("\\u%04x".format(character.code)) else append(character)
        }
      }
      append('"')
    }
}
