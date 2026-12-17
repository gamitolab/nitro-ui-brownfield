import NitroBrownfield
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // The host's providers first: they do not depend on the JavaScript runtime and survive its restarts.
    HostContracts.provideAll()
    // Eager boot, so the bundle's module-level providers exist before any React screen opens (the module-level fallback).
    // The bundle the build embeds; a Debug build paired with a dev server loads the server's scripts instead.
    #if DEBUG
    let file = "main.js"
    #else
    let file = "main.hbc"
    #endif
    BrownfieldRuntime.shared.configure(bundle: .embedded(path: file, bundle: .main), bootPolicy: .eager)
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
  }
}
