// An existing UIKit app that consumes one binary: `HostUI`, the Swift package `nuib package` writes from
// examples/surfaces. The React content (main.hbc and the React framework compiled to native code) is inside that
// binary: this app has no JavaScript, no bundler step and no C++ interop.
import HostUI
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    // The app's contract providers first: they do not depend on the runtime, and React may call them as soon as it boots.
    AppServicesHost.provide()
    // The generated entry point: configures the runtime with the content packaged in the binary. With the lazy
    // policy, Nitro UI boots only when a screen asks for its first surface.
    HostUI.start(policy: .lazy)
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
