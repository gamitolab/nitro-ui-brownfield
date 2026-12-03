import SwiftUI
import ViewerArtifact

/// The viewer: a minimal native app that only serves to work on the project's surfaces without the real app.
/// It links the project's artifact (dev variant) and uses only its public API, like any app that embeds it, so it is
/// also an integration test of that API. A paired viewer loads the dev server's scripts (Fast Refresh, reload, the
/// development indicator and menu come from the library); unpaired it starts from the artifact's embedded content.
@main
struct ViewerApp: App {
  @UIApplicationDelegateAdaptor private var delegate: ViewerAppDelegate

  var body: some Scene {
    WindowGroup {
      SurfaceListView(catalogue: Artifact.catalogue, loaded: ViewerData.load())
    }
  }
}

final class ViewerAppDelegate: NSObject, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    // Set before the first boot, so the boot report of every stage reaches the timings panel.
    BrownfieldRuntime.shared.observer = TimingsStore.shared
    // Eager: the runtime boots at launch, so the four boot stages are measured before the first surface opens.
    Artifact.start(policy: .eager)
    return true
  }

  func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
    BrownfieldRuntime.shared.handleMemoryPressure()
  }
}
