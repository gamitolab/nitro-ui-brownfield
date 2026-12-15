package com.margelo.nitro.brownfield

import androidx.annotation.RestrictTo
import com.margelo.nitro.core.Callback
import com.margelo.nitro.renderer.HybridViewControllerSpec
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.JavaScriptObservers
import nitroui.brownfield.SurfaceHandlers
import nitroui.brownfield.SurfaceFailureReason

/**
 * Android side of the `SurfaceRegistry` Nitro spec. JavaScript runs on the main Looper, so every
 * call arrives on the main thread and is forwarded to the runtime manager.
 *
 * `internal`: the engine finds it by class name through JNI (the generated spec names it), which
 * Kotlin visibility does not affect.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal class HybridSurfaceRegistry : HybridSurfaceRegistrySpec() {
  companion object : HybridSurfaceRegistrySpec.Companion {
    override fun installHandlers(
      mount: Callback<(request: SurfaceMountRequest, controller: HybridViewControllerSpec) -> Unit>,
      update: Callback<(surfaceId: String, propsJson: String) -> Unit>,
      unmount: Callback<(surfaceId: String) -> Unit>,
    ) {
      BrownfieldRuntime.install(SurfaceHandlers(mount, update, unmount))
    }

    override fun installObservers(
      activityChanged: Callback<(surfaceId: String, isActive: Boolean) -> Unit>,
      runtimeWillDestroy: Callback<() -> Unit>,
    ) {
      JavaScriptObservers.install(activityChanged, runtimeWillDestroy)
    }

    override fun reportReady(surfaceId: String) {
      BrownfieldRuntime.reportReady(surfaceId)
    }

    override fun reportFailed(report: SurfaceFailureReport) {
      val cause =
        when (report.cause) {
          SurfaceFailureCause.BUNDLE_MISSING -> SurfaceFailureReason.BundleMissing
          SurfaceFailureCause.FINGERPRINT_MISMATCH -> SurfaceFailureReason.FingerprintMismatch
          SurfaceFailureCause.EVALUATION_ERROR -> SurfaceFailureReason.EvaluationError
          SurfaceFailureCause.SURFACE_NOT_REGISTERED -> SurfaceFailureReason.SurfaceNotRegistered
          SurfaceFailureCause.RENDER_EXCEPTION -> SurfaceFailureReason.RenderException
        }
      BrownfieldRuntime.reportFailed(report.surfaceId, cause, report.message)
    }
  }
}
