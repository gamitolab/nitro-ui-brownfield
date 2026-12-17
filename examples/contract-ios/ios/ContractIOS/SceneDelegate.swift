import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: windowScene)
    window.backgroundColor = .systemBackground
    let navigation = UINavigationController()
    let runner = ScenarioRunner(navigation: navigation)
    navigation.viewControllers = [HomeViewController(runner: runner)]
    window.rootViewController = navigation
    window.makeKeyAndVisible()
    self.window = window
    // `-ContractScenario <id>` (or `all`) runs a scenario at launch, without touching the screen (README, "Running the scenarios").
    if let id = UserDefaults.standard.string(forKey: "ContractScenario") {
      Task {
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        await runner.run(id)
      }
    }
  }
}
