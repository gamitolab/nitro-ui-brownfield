// The showcase host: a UIKit app that consumes one binary, `ShowcaseUI`, the Swift package `nuib package` writes from
// surfaces/. The React content is inside that binary: this app has no JavaScript and no bundler step.
import ShowcaseUI
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // Lazy: Nitro UI boots when the first surface opens (Home's TrailCard), so the boot shows up in its timings.
    ShowcaseUI.start(policy: .lazy)
    // Home's boot stages and runtime chip read the runtime's changes; installed before the first host opens.
    RuntimeWatcher.shared.install()
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
  }

  /// The library does this itself after 0.1.1. This app builds on the published 0.1.1, so it still forwards the call.
  func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
    BrownfieldRuntime.shared.handleMemoryPressure()
  }
}
