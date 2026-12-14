internal import Foundation
internal import NitroModules
internal import NitroUIRenderer

/// iOS side of the `SurfaceRegistry` Nitro spec. JavaScript runs on the main thread, so every call
/// arrives on the main actor and is forwarded to the engine, which reports to the facade.
final class HybridSurfaceRegistry: HybridSurfaceRegistrySpec {
  static func installHandlers(
    mount: any Callback<(SurfaceMountRequest, any HybridViewControllerSpec), Void>,
    update: any Callback<(String, String), Void>,
    unmount: any Callback<(String), Void>
  ) throws {
    MainActor.assumeIsolated {
      EngineImpl.shared.install(SurfaceHandlers(mount: mount, update: update, unmount: unmount))
    }
  }

  static func installObservers(
    activityChanged: any Callback<(String, Bool), Void>,
    runtimeWillDestroy: any Callback<(), Void>
  ) throws {
    MainActor.assumeIsolated {
      EngineImpl.shared.install(RuntimeObservers(activityChanged: activityChanged, runtimeWillDestroy: runtimeWillDestroy))
    }
  }

  static func reportReady(surfaceId: String) throws {
    MainActor.assumeIsolated {
      EngineImpl.shared.reportReady(surfaceId)
    }
  }

  static func reportFailed(report: SurfaceFailureReport) throws {
    MainActor.assumeIsolated {
      EngineImpl.shared.reportFailed(report)
    }
  }
}
