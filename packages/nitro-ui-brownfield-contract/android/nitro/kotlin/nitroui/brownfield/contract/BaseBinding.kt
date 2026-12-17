package nitroui.brownfield.contract

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.BrownfieldRuntimeListener
import nitroui.brownfield.SurfaceActivity

/**
 * THE ANDROID BINDING: the runtime's ports bound to the base's real signals (`nitroui.brownfield`) and to
 * the platform's main thread ([AndroidMainThread]). Lives in the Android library only (`nitro/kotlin`); the JVM-tested
 * runtime (`src/main/kotlin`) never imports the base.
 */
internal object BaseBinding {
  /** Binds once; later calls do nothing. Main thread (the base's `addListener` checks it). */
  fun bind() {
    if (ContractRuntime.current() != null) return
    val signals = BaseSignals(
      readActivity = { id -> BrownfieldRuntime.activity(id)?.let { SurfaceActivityState(it.isActive, it.activatedAt) } },
      readGeneration = { BrownfieldRuntime.generation },
    )
    BrownfieldRuntime.addListener(
      object : BrownfieldRuntimeListener {
        override fun onRuntimeWillDestroy(generation: Long) = signals.runtimeWillDestroy(generation)

        override fun onRuntimeReady(generation: Long) = signals.runtimeReady(generation)

        override fun onSurfaceActivityChanged(surfaceId: String, activity: SurfaceActivity?) = signals.surfaceChanged(surfaceId)
      },
    )
    ContractRuntime.bind(RuntimePorts(AndroidMainThread, signals, signals))
  }
}

/**
 * Load time on Android: the library's manifest declares this provider, so the app process creates it on the main
 * thread before `Application.onCreate`, before any app code can call `Contracts`. It binds the runtime and serves no
 * data. Safe before `BrownfieldRuntime.configure`: binding only reads and adds a listener.
 */
internal class ContractBindingProvider : ContentProvider() {
  override fun onCreate(): Boolean {
    BaseBinding.bind()
    return true
  }

  override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null

  override fun getType(uri: Uri): String? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
