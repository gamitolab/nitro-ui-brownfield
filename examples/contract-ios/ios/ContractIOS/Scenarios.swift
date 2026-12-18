import Foundation
import NitroBrownfield
import NitroBrownfieldContract
import UIKit

/// One tap per scenario; each ends in one line `<id> PASS|FAIL|SKIP <detail>` (README, "Running the scenarios").
struct Scenario {
  let id: String
  let title: String
  let run: @MainActor (ScenarioRunner) async -> Void
}

@MainActor
final class ScenarioRunner {
  let navigation: UINavigationController
  private(set) var running = false

  init(navigation: UINavigationController) {
    self.navigation = navigation
  }

  static let order = Order(id: "A-42", total: 40, items: ["latte", "croissant"])

  static let all: [Scenario] = [
    Scenario(id: "host-calls", title: "Host calls React: every member kind") { await $0.hostCalls() },
    Scenario(id: "host-void", title: "Host void call to React: at once, in order, typed failure") { await $0.hostVoid() },
    Scenario(id: "react-checks", title: "React calls the host: every member kind, failures, nobody") { await $0.reactChecks() },
    Scenario(id: "explicit-named", title: "Explicit form: the named screen answers") { await $0.explicitNamed() },
    Scenario(id: "explicit-not-provided", title: "Explicit form: the named screen does not provide") { await $0.explicitNotProvided() },
    Scenario(id: "latest-two-active", title: "Latest active: two active blocks, the later one answers") { await $0.latestTwoActive() },
    Scenario(id: "latest-push", title: "Latest active: push covers, pop uncovers") { await $0.latestPush() },
    Scenario(id: "latest-tabs", title: "Latest active: tabs") { await $0.latestTabs() },
    Scenario(id: "latest-sheet", title: "Latest active: a sheet over a screen") { await $0.latestSheet() },
    Scenario(id: "latest-cover", title: "Latest active: order kept after a full-screen cover") { await $0.latestCover() },
    Scenario(id: "module-fallback", title: "Module-level fallback: no active screen provides") { await $0.moduleFallback() },
    Scenario(id: "nobody-provides", title: "Nobody provides: the host decides") { await $0.nobodyProvides() },
    Scenario(id: "provider-change", title: "Provider change: reference and listener follow") { await $0.providerChange() },
    Scenario(id: "host-swap", title: "Host provider change: React follows") { await $0.hostSwap() },
    Scenario(id: "covered-value", title: "Value changes 100 times while covered") { await $0.coveredValue() },
    Scenario(id: "back-sync", title: "Back button answered by React in the same call") { await $0.backSync() },
    Scenario(id: "thread-sync", title: "Sync call from a background thread") { await $0.threadSync() },
    Scenario(id: "thread-promise", title: "Promise call from a background thread") { await $0.threadPromise() },
    Scenario(id: "host-provider-failed", title: "React provider throws and rejects") { await $0.hostProviderFailed() },
    Scenario(id: "restart", title: "Runtime restart: lines dropped, host providers survive") { await $0.restart() },
    Scenario(id: "restart-in-provider", title: "Restart from a host provider React is calling") { await $0.restartInProvider() },
    Scenario(id: "restart-in-listener", title: "Restart from a listener of a React value") { await $0.restartInListener() },
    Scenario(id: "restart-in-frame", title: "Restart from a host provider React called in an animation frame") { await $0.restartInFrame() },
    Scenario(id: "restart-on-tap", title: "Restart from a host provider a React press handler called (needs a tap)") { await $0.restartOnTap() },
  ]

  /// Runs one scenario by id, or every scenario in order for `all`.
  func run(_ id: String) async {
    guard !running else {
      DemoLog.line("\(id) SKIP another scenario is running")
      return
    }
    running = true
    defer { running = false }
    let chosen = id == "all" ? Self.all : Self.all.filter { $0.id == id }
    if chosen.isEmpty { DemoLog.line("\(id) FAIL unknown scenario") }
    for scenario in chosen {
      await home()
      await scenario.run(self)
      await home()
    }
    if id == "all" { DemoLog.line("all DONE \(chosen.count) scenarios") }
  }

  // MARK: Navigation helpers

  /// Long enough for a pushed screen to mount and appear (and so become active).
  func settle(_ seconds: Double = 1.0) async {
    try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
  }

  func push(_ screen: UIViewController) async {
    navigation.pushViewController(screen, animated: false)
    await settle()
  }

  func pop() async {
    navigation.popViewController(animated: false)
    await settle()
  }

  func present(_ screen: UIViewController, style: UIModalPresentationStyle = .pageSheet) async {
    screen.modalPresentationStyle = style
    await withCheckedContinuation { done in navigation.present(screen, animated: false) { done.resume() } }
    await settle()
  }

  func dismiss() async {
    await withCheckedContinuation { done in navigation.dismiss(animated: false) { done.resume() } }
    await settle()
  }

  func home() async {
    if navigation.presentedViewController != nil { await dismiss() }
    if navigation.viewControllers.count > 1 {
      navigation.popToRootViewController(animated: false)
      await settle(0.5)
    }
  }

  private func who() -> String { attempt { try Contracts.consume(Orders.self).whoAnswers() } }

  // MARK: Every member kind, host to React

  func hostCalls() async {
    var v = Verdict("host-calls")
    await push(Screens.orders("A"))
    let orders = Contracts.consume(Orders.self)
    v.check(who() == "value:screen:A", "whoAnswers sync -> \(who())")
    var heard: [Double] = []
    let subscription = orders.cartCount.addListener { heard.append($0) }
    let shown = attempt { try orders.showOrder(id: "A-42") }
    // showOrder changed React state; the new cart count is on the host when the call returns (same call).
    let sameCall = attempt { try orders.cartCount.current }
    v.check(shown == "value:true", "showOrder sync -> \(shown)")
    v.check(sameCall == "value:1.0", "cartCount right after showOrder -> \(sameCall)")
    let summary = await attemptAsync { try await orders.summarize(order: Self.order) }
    v.check(summary.contains("id: \"A-42\"") && summary.contains("lines: 2.0") && summary.contains("label: \"A\""), "summarize Promise struct -> \(summary)")
    let mark = DemoLog.lines.count
    let noted = attempt { try orders.note(text: "from the host") }
    let arrived = await DemoLog.waitFor("note STEP screen:A", after: mark, timeout: 2)
    v.check(noted == "value:()" && arrived != nil, "note void -> \(noted), React saw it: \(arrived != nil)")
    await settle(0.5)
    v.check(heard.last == 1, "cartCount listener heard \(heard)")
    subscription.remove()
    v.finish()
  }

  /// A host `void` call to a React provider: on the main thread it runs before it returns, so React's line is
  /// already logged when the call returns, and a failure inside the provider throws at the call. From a background
  /// thread it returns at once and runs on the main thread later.
  func hostVoid() async {
    var v = Verdict("host-void")
    await push(Screens.orders("A"))
    let orders = Contracts.consume(Orders.self)
    var mark = DemoLog.lines.count
    let noted = attempt { try orders.note(text: "in order") }
    let ranFirst = DemoLog.lines.dropFirst(mark).contains { $0.hasPrefix("note STEP screen:A received \"in order\"") }
    v.check(noted == "value:()" && ranFirst, "note -> \(noted), React ran it before the call returned: \(ranFirst)")
    let failed = attempt { try orders.note(text: "fail: on purpose") }
    v.check(failed == "error:providerFailed", "a failing note -> \(failed)")
    mark = DemoLog.lines.count
    let off = await OffMainCall { try orders.note(text: "off main"); return "returned" }.runOnBackgroundThread()
    let later = await DemoLog.waitFor("note STEP screen:A received \"off main\"", after: mark, timeout: 2)
    v.check(off == "value:returned mainThread=false" && later != nil, "from a background thread -> \(off), ran later on the main thread: \(later != nil)")
    v.finish()
  }

  // MARK: React to host (the checks run in React; their lines arrive through Journal)

  func reactChecks() async {
    let mark = DemoLog.lines.count
    await push(Screens.shop(run: true))
    var v = Verdict("react-checks")
    for id in ["react-calls", "react-provider-failed", "react-nobody", "mismatch", "react-loyalty"] {
      let line = await DemoLog.waitFor("\(id) ", after: mark, timeout: 8)
      let status = line.map { String($0.dropFirst(id.count + 1).prefix(4)) } ?? "no line"
      // A skipped row passes nothing: the result line names it.
      if status == "SKIP" { v.skip(id, "\(id): SKIP") } else { v.check(status == "PASS", "\(id): \(status)") }
    }
    v.finish()
  }

  // MARK: The explicit form

  func explicitNamed() async {
    var v = Verdict("explicit-named")
    let screen = Screens.orders("A")
    await push(screen)
    v.check(attempt { try screen.consume(Orders.self).whoAnswers() } == "value:screen:A", "explicit form answers screen:A")
    await push(CoverViewController())
    let covered = attempt { try screen.consume(Orders.self).whoAnswers() }
    v.check(covered == "value:screen:A", "explicit form reaches the covered screen -> \(covered)")
    v.finish()
  }

  func explicitNotProvided() async {
    var v = Verdict("explicit-not-provided")
    let screen = Screens.plain()
    await push(screen)
    let result = attempt { try screen.consume(Orders.self).whoAnswers() }
    v.check(result == "error:notProvidedHere", "explicit form to a screen that does not provide -> \(result)")
    v.check(who() == "value:module", "nobody named: the module-level line answers -> \(who())")
    v.finish()
  }

  // MARK: The latest active screen answers

  func latestTwoActive() async {
    var v = Verdict("latest-two-active")
    let screen = TwoBlocksViewController()
    await push(screen)
    v.check(who() == "value:screen:top", "one block -> \(who())")
    screen.addBottom()
    await settle()
    v.check(who() == "value:screen:bottom", "two active blocks, the later one answers -> \(who())")
    screen.removeBottom()
    await settle()
    v.check(who() == "value:screen:top", "bottom removed -> \(who())")
    v.finish()
  }

  func latestPush() async {
    var v = Verdict("latest-push")
    await push(Screens.orders("A"))
    v.check(who() == "value:screen:A", "A shown -> \(who())")
    await push(Screens.orders("B"))
    v.check(who() == "value:screen:B", "B pushed over A -> \(who())")
    await pop()
    v.check(who() == "value:screen:A", "B popped -> \(who())")
    v.finish()
  }

  func latestTabs() async {
    var v = Verdict("latest-tabs")
    let tabs = UITabBarController()
    let first = Screens.orders("A")
    let second = Screens.orders("B")
    first.tabBarItem = UITabBarItem(title: "A", image: nil, tag: 0)
    second.tabBarItem = UITabBarItem(title: "B", image: nil, tag: 1)
    tabs.viewControllers = [first, second]
    tabs.title = "Tabs"
    await push(tabs)
    v.check(who() == "value:screen:A", "tab A -> \(who())")
    tabs.selectedIndex = 1
    await settle()
    v.check(who() == "value:screen:B", "tab B -> \(who())")
    tabs.selectedIndex = 0
    await settle()
    v.check(who() == "value:screen:A", "back to tab A -> \(who())")
    v.finish()
  }

  func latestSheet() async {
    var v = Verdict("latest-sheet")
    await push(Screens.orders("A"))
    await present(CoverViewController())
    v.check(who() == "value:screen:A", "native sheet over A: A stays active -> \(who())")
    await dismiss()
    await present(Screens.orders("B"))
    v.check(who() == "value:screen:B", "React sheet B over A: B is the latest active -> \(who())")
    await dismiss()
    v.check(who() == "value:screen:A", "sheet dismissed -> \(who())")
    v.finish()
  }

  /// Two blocks under a full-screen cover keep their order when it is dismissed. Block A became active
  /// after block B. Run with A on the left, then on the right: UIKit reports the two in a fixed order on dismissal, so
  /// without the kept order one of the two arrangements would hand the answer to B.
  func latestCover() async {
    var v = Verdict("latest-cover")
    for lateOnLeft in [true, false] {
      let side = lateOnLeft ? "A left" : "A right"
      let screen = SideBySideViewController(lateOnLeft: lateOnLeft)
      await push(screen)
      v.check(who() == "value:screen:B", "\(side): block B alone -> \(who())")
      screen.addBlockA()
      await settle()
      v.check(who() == "value:screen:A", "\(side): block A added later answers -> \(who())")
      await present(CoverViewController(), style: .fullScreen)
      v.check(who() == "value:module", "\(side): full-screen native cover over both -> \(who())")
      await dismiss()
      v.check(who() == "value:screen:A", "\(side): cover dismissed: the order is kept -> \(who())")
      await home()
    }
    v.finish()
  }

  // MARK: The module-level fallback, and nobody provides

  func moduleFallback() async {
    var v = Verdict("module-fallback")
    v.check(who() == "value:module", "no React screen open -> \(who())")
    await push(Screens.orders("A"))
    await push(CoverViewController())
    v.check(who() == "value:module", "A covered by a native screen -> \(who())")
    v.finish()
  }

  func nobodyProvides() async {
    var v = Verdict("nobody-provides")
    let coupons = Contracts.consume(Coupons.self)
    let sync = attempt { try coupons.apply(code: "WELCOME") }
    let later = await attemptAsync { try await coupons.applyLater(code: "WELCOME") }
    v.check(sync == "error:noProvider", "apply -> \(sync)")
    v.check(later == "error:noProvider", "applyLater -> \(later)")
    // The app decides: nobody provides coupons, so the host shows its own coupon form.
    if sync == "error:noProvider" { DemoLog.line("nobody-provides STEP the host falls back to its native coupon form") }
    v.finish()
  }

  // MARK: Provider change

  func providerChange() async {
    var v = Verdict("provider-change")
    let orders = Contracts.consume(Orders.self)
    var heard: [Double] = []
    let subscription = orders.cartCount.addListener { heard.append($0) }
    v.check(attempt { try orders.whoAnswers() } == "value:module", "held reference at home -> module")
    v.check(attempt { try orders.cartCount.current } == "value:100.0", "cartCount at home -> \(attempt { try orders.cartCount.current })")
    await push(Screens.orders("A"))
    v.check(attempt { try orders.whoAnswers() } == "value:screen:A", "same reference with A open -> \(attempt { try orders.whoAnswers() })")
    v.check(attempt { try orders.cartCount.current } == "value:0.0", "cartCount follows A -> \(attempt { try orders.cartCount.current })")
    await pop()
    v.check(attempt { try orders.whoAnswers() } == "value:module", "A closed -> \(attempt { try orders.whoAnswers() })")
    v.check(heard.suffix(2) == [0, 100], "listener followed: \(heard)")
    subscription.remove()
    v.finish()
  }

  func hostSwap() async {
    var v = Verdict("host-swap")
    await push(Screens.shop(run: false))
    let mark = DemoLog.lines.count
    do {
      HostContracts.shopProvision = try Contracts.provide(Shop.self, HostContracts.altShop)
    } catch {
      v.check(false, "provide the second Shop: \(describe(error))")
    }
    let line = await DemoLog.waitFor("host-swap STEP session=member-7", after: mark, timeout: 3)
    v.check(line?.contains("translate=Basket") ?? false, "React's reference and session follow the new provider -> \(line ?? "no line")")
    do {
      HostContracts.shopProvision = try Contracts.provide(Shop.self, HostContracts.shop)
    } catch {
      v.check(false, "provide the first Shop again: \(describe(error))")
    }
    v.finish()
  }

  // MARK: Gate

  func coveredValue() async {
    var v = Verdict("covered-value")
    let screen = Screens.orders("A")
    await push(screen)
    let gauge = screen.consume(Gauge.self)
    _ = attempt { try gauge.mark() }
    await push(CoverViewController())
    let start = HostContracts.ticker.count.value
    for step in 1...100 { HostContracts.ticker.count.set(start + Double(step)) }
    await settle(0.5)
    let whileCovered = attempt { try gauge.report() }
    v.check(whileCovered.contains("renders: 0.0"), "renders while covered -> \(whileCovered)")
    await pop()
    let back = attempt { try gauge.report() }
    v.check(back.contains("renders: 1.0") && back.contains("lastSeen: \(start + 100)"), "one render with the latest value on return -> \(back)")
    v.finish()
  }

  // MARK: Back button

  func backSync() async {
    var v = Verdict("back-sync")
    let screen = Screens.editor()
    await push(screen)
    let handler = Contracts.consume(BackHandler.self)
    v.check(attempt { try handler.unsaved.current } == "value:true", "unsaved before back")
    let first = screen.pressBack()
    // handleBack clears the draft; the commit that shows it also disables the editor's line (`enabled: unsaved`).
    // So when the call returns, nobody provides BackHandler any more: that is the proof the commit ran in the call.
    let after = attempt { try handler.unsaved.current }
    v.check(first == "handled by React", "first back -> \(first)")
    v.check(after == "error:noProvider", "line disabled when handleBack returns (the draft is gone) -> \(after)")
    let explicit = attempt { try screen.consume(BackHandler.self).handleBack() }
    v.check(explicit == "error:notProvidedHere", "explicit form once disabled -> \(explicit)")
    let second = screen.pressBack()
    await settle(0.5)
    v.check(second == "nobody answers" && navigation.topViewController !== screen, "second back closes natively -> \(second)")
    v.finish()
  }

  // MARK: Threads

  func threadSync() async {
    var v = Verdict("thread-sync")
    await push(Screens.orders("A"))
    let result = await OffMainCall { try Contracts.consume(Orders.self).whoAnswers() }.runOnBackgroundThread()
    v.check(result.hasPrefix("error:wrongThread") && result.hasSuffix("mainThread=false"), "sync call off the main thread -> \(result)")
    v.check(who() == "value:screen:A", "the app is still alive and answers -> \(who())")
    v.finish()
  }

  func threadPromise() async {
    var v = Verdict("thread-promise")
    await push(Screens.orders("A"))
    let order = Self.order
    let result = await Task.detached(priority: .userInitiated) { () -> String in
      let started = onMainThread()
      do {
        let summary = try await Contracts.consume(Orders.self).summarize(order: order)
        return "value:\(summary.label) startedOnMain=\(started)"
      } catch {
        return "error:\(reasonName(error)) startedOnMain=\(started)"
      }
    }.value
    v.check(result == "value:A startedOnMain=false", "Promise call from a detached task -> \(result)")
    v.finish()
  }

  // MARK: Failures

  func hostProviderFailed() async {
    var v = Verdict("host-provider-failed")
    await push(Screens.orders("A"))
    let orders = Contracts.consume(Orders.self)
    do {
      _ = try orders.failNow(reason: "boom")
      v.check(false, "failNow answered")
    } catch {
      v.check(reasonName(error) == "providerFailed" && describe(error).contains("boom"), "failNow -> \(describe(error))")
    }
    do {
      _ = try await orders.failLater(reason: "boom")
      v.check(false, "failLater answered")
    } catch {
      v.check(reasonName(error) == "providerFailed" && describe(error).contains("boom"), "failLater -> \(describe(error))")
    }
    v.finish()
  }

  // MARK: Restart

  func restart() async {
    var v = Verdict("restart")
    let orders = Contracts.consume(Orders.self)
    let loyalty = Contracts.consume(Loyalty.self)
    v.check(attempt { try orders.whoAnswers() } == "value:module", "module line before restart")
    // Give the module-level React state something to lose: one redeem adds 10 to the 120 points it starts with.
    let redeemed = await attemptAsync { try await loyalty.redeem(code: "BEFORE-RESTART") }
    v.check(redeemed != "value:120.0" && redeemed.hasPrefix("value:"), "redeem before restart -> \(redeemed)")
    let generation = BrownfieldRuntime.shared.generation
    BrownfieldRuntime.shared.restart()
    // The base boots again inside restart(), so the new runtime's module line may already answer here. What must not
    // answer is the old runtime's line: its points (the redeemed value) are gone right away.
    let during = attempt { try orders.whoAnswers() }
    let pointsNow = attempt { try loyalty.points.current }
    v.check(
      BrownfieldRuntime.shared.generation != generation && pointsNow != redeemed,
      "right after restart -> \(during), points -> \(pointsNow) (not the old runtime's \(redeemed))")
    var again = during
    for _ in 0..<50 where again != "value:module" {
      await settle(0.2)
      again = attempt { try orders.whoAnswers() }
    }
    v.check(again == "value:module", "the new runtime's module line answers -> \(again)")
    let points = attempt { try loyalty.points.current }
    v.check(points == "value:120.0", "the old runtime's lines are gone: points start over -> \(points)")
    let hostLine = attempt { try Contracts.consume(Shop.self).translate(key: "cart.title") }
    v.check(hostLine == "value:Cart", "the host's Shop provider survived -> \(hostLine)")
    v.finish()
  }

  // MARK: Restart from inside a JavaScript call

  /// A host provider that React calls restarts the runtime: the module-level `note` (a host `void` call to React, which
  /// runs inside the host's call) writes a line through `Journal.write`, and that host provider calls
  /// `restart()` inside that JavaScript call.
  func restartInProvider() async {
    var v = Verdict("restart-in-provider")
    let orders = Contracts.consume(Orders.self)
    let loyalty = Contracts.consume(Loyalty.self)
    v.check(who() == "value:module", "module line before -> \(who())")
    let redeemed = await attemptAsync { try await loyalty.redeem(code: "BEFORE-RESTART") }
    let before = BrownfieldRuntime.shared.generation
    let mark = DemoLog.lines.count
    HostContracts.journal.restartOn = (match: "note STEP module received \"restart-in-provider\"", scenario: "restart-in-provider")
    let noted = attempt { try orders.note(text: "restart-in-provider") }
    let returned = await DemoLog.waitFor("restart-in-provider STEP restart() returned", after: mark, timeout: 5)
    HostContracts.journal.restartOn = nil
    v.check(
      returned?.hasSuffix("replaced inside the call: false") == true,
      "the host provider restarted from inside JavaScript (note -> \(noted)): \(stepText(returned, "restart-in-provider"))")
    await afterRestart(&v, before: before, redeemed: redeemed, orders: orders, loyalty: loyalty)
    v.finish()
  }

  /// A native listener of a React-provided value restarts the runtime while JavaScript delivers the change.
  func restartInListener() async {
    var v = Verdict("restart-in-listener")
    let orders = Contracts.consume(Orders.self)
    let loyalty = Contracts.consume(Loyalty.self)
    v.check(who() == "value:module", "module line before -> \(who())")
    let start = attempt { try loyalty.points.current }
    let before = BrownfieldRuntime.shared.generation
    let mark = DemoLog.lines.count
    let fired = OneShot()
    let subscription = loyalty.points.addListener { value in
      guard !fired.done else { return }
      fired.done = true
      restartInsideJavaScript("restart-in-listener", from: "a listener of Loyalty.points, heard \(value)")
    }
    // redeem adds 10 to the points in JavaScript, which pushes the change to the listener above.
    let redeemed = await attemptAsync { try await loyalty.redeem(code: "IN-LISTENER") }
    let returned = await DemoLog.waitFor("restart-in-listener STEP restart() returned", after: mark, timeout: 5)
    v.check(
      returned?.hasSuffix("replaced inside the call: false") == true,
      "the listener restarted from inside JavaScript: \(stepText(returned, "restart-in-listener"))")
    v.check(redeemed.hasPrefix("value:") || redeemed == "error:runtimeGone", "the redeem that pushed the change -> \(redeemed)")
    await afterRestart(&v, before: before, redeemed: start, orders: orders, loyalty: loyalty)
    subscription.remove()
    v.finish()
  }

  /// No host call is on the stack: React writes a line from `requestAnimationFrame`, so JavaScript is entered from the
  /// display link's frame callback, and the host provider `Journal.write` calls `restart()` inside it.
  func restartInFrame() async {
    var v = Verdict("restart-in-frame")
    await push(Screens.orders("A"))
    let trigger = "frame STEP screen:A restart-in-frame"
    let before = BrownfieldRuntime.shared.generation
    let mark = DemoLog.lines.count
    HostContracts.journal.restartOn = (match: trigger, scenario: "restart-in-frame")
    let noted = attempt { try Contracts.consume(Orders.self).note(text: "frame:restart-in-frame") }
    let heardInsideNote = DemoLog.lines.dropFirst(mark).contains { $0.hasPrefix(trigger) }
    v.check(noted == "value:()" && !heardInsideNote, "note scheduled the frame and returned -> \(noted), line written inside note: \(heardInsideNote)")
    let returned = await DemoLog.waitFor("restart-in-frame STEP restart() returned", after: mark, timeout: 5)
    HostContracts.journal.restartOn = nil
    v.check(
      returned?.hasSuffix("replaced inside the call: false") == true,
      "the host provider restarted from inside the frame callback: \(stepText(returned, "restart-in-frame"))")
    var again = who()
    for _ in 0..<50 where again != "value:screen:A" || BrownfieldRuntime.shared.generation == before {
      await settle(0.2)
      again = who()
    }
    let now = BrownfieldRuntime.shared.generation
    v.check(now > before && again == "value:screen:A", "a new runtime, screen A live again -> generation \(before) -> \(now), \(again)")
    v.finish()
  }

  /// A real tap: the press handler of the screen's "Restart from a tap" button writes a line through
  /// `Journal.write`, and that host provider calls `restart()` inside the JavaScript call. The scenario waits up to
  /// 60 s for the tap, which a person or a UI test (`ContractIOSUITests`) delivers.
  func restartOnTap() async {
    var v = Verdict("restart-on-tap")
    await push(Screens.orders("T"))
    let trigger = "tap STEP screen:T restart-on-tap"
    let before = BrownfieldRuntime.shared.generation
    let mark = DemoLog.lines.count
    HostContracts.journal.restartOn = (match: trigger, scenario: "restart-on-tap")
    DemoLog.line("restart-on-tap STEP waiting for a tap on \"Restart from a tap\"")
    let returned = await DemoLog.waitFor("restart-on-tap STEP restart() returned", after: mark, timeout: 60)
    HostContracts.journal.restartOn = nil
    let tapped = DemoLog.lines.dropFirst(mark).contains { $0.hasPrefix(trigger) }
    v.check(tapped, "the press handler wrote its line -> \(tapped)")
    v.check(
      returned?.hasSuffix("replaced inside the call: false") == true,
      "the host provider restarted from inside the press handler's call: \(stepText(returned, "restart-on-tap"))")
    var again = who()
    for _ in 0..<50 where again != "value:screen:T" || BrownfieldRuntime.shared.generation == before {
      await settle(0.2)
      again = who()
    }
    let now = BrownfieldRuntime.shared.generation
    v.check(now > before && again == "value:screen:T", "a new runtime, screen T live again -> generation \(before) -> \(now), \(again)")
    v.finish()
  }

  private func stepText(_ line: String?, _ scenario: String) -> String {
    line.map { String($0.dropFirst("\(scenario) STEP ".count)) } ?? "no line"
  }

  /// The checks after a restart: a new runtime, its module line answers, the old lines are gone, host providers live.
  private func afterRestart(_ v: inout Verdict, before: UInt64, redeemed: String, orders: OrdersConsumer, loyalty: LoyaltyConsumer) async {
    var again = attempt { try orders.whoAnswers() }
    // A restart called inside a JavaScript call runs on a later main run-loop turn: wait for the new runtime, not only
    // for an answer (the old runtime's module line answers until then).
    for _ in 0..<50 where again != "value:module" || BrownfieldRuntime.shared.generation == before {
      await settle(0.2)
      again = attempt { try orders.whoAnswers() }
    }
    let now = BrownfieldRuntime.shared.generation
    v.check(now > before, "a new runtime: generation \(before) -> \(now)")
    v.check(again == "value:module", "the new runtime's module line answers -> \(again)")
    let points = attempt { try loyalty.points.current }
    v.check(points == "value:120.0", "the old runtime's lines are gone: points start over -> \(points) (before: \(redeemed))")
    let hostLine = attempt { try Contracts.consume(Shop.self).translate(key: "cart.title") }
    v.check(hostLine == "value:Cart", "the host's Shop provider survived -> \(hostLine)")
  }
}

/// A flag a listener sets once.
@MainActor
final class OneShot {
  var done = false
}
