package dev.nitroui.brownfield.example.contract.android

import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.contract.BackHandler
import nitroui.brownfield.contract.Contracts
import nitroui.brownfield.contract.Coupons
import nitroui.brownfield.contract.Gauge
import nitroui.brownfield.contract.Loyalty
import nitroui.brownfield.contract.Order
import nitroui.brownfield.contract.Orders
import nitroui.brownfield.contract.Shop
import nitroui.brownfield.contract.consume

/** One tap per scenario; each ends in one line `<id> PASS|FAIL|SKIP <detail>` (README, "Running the scenarios"). */
class Scenario(val id: String, val title: String, val run: suspend (ScenarioRunner) -> Unit)

class ScenarioRunner(private val activity: MainActivity) {
  private var running = false

  companion object {
    val ORDER = Order(id = "A-42", total = 40.0, items = listOf("latte", "croissant"))

    val ALL = listOf(
      Scenario("host-calls", "Host calls React: every member kind") { it.hostCalls() },
      Scenario("host-void", "Host void call to React: at once, in order, typed failure") { it.hostVoid() },
      Scenario("react-checks", "React calls the host: every member kind, failures, nobody") { it.reactChecks() },
      Scenario("explicit-named", "Explicit form: the named screen answers") { it.explicitNamed() },
      Scenario("explicit-not-provided", "Explicit form: the named screen does not provide") { it.explicitNotProvided() },
      Scenario("latest-two-active", "Latest active: two active blocks, the later one answers") { it.latestTwoActive() },
      Scenario("latest-push", "Latest active: push covers, pop uncovers") { it.latestPush() },
      Scenario("latest-tabs", "Latest active: tabs") { it.latestTabs() },
      Scenario("latest-sheet", "Latest active: a sheet over a screen") { it.latestSheet() },
      Scenario("latest-cover", "Latest active: order kept after a full-screen cover") { it.latestCover() },
      Scenario("module-fallback", "Module-level fallback: no active screen provides") { it.moduleFallback() },
      Scenario("nobody-provides", "Nobody provides: the host decides") { it.nobodyProvides() },
      Scenario("provider-change", "Provider change: reference and listener follow") { it.providerChange() },
      Scenario("host-swap", "Host provider change: React follows") { it.hostSwap() },
      Scenario("covered-value", "Value changes 100 times while covered") { it.coveredValue() },
      Scenario("back-sync", "Back button answered by React in the same call") { it.backSync() },
      Scenario("thread-sync", "Sync call from a background thread") { it.threadSync() },
      Scenario("thread-promise", "Promise call from a background thread") { it.threadPromise() },
      Scenario("host-provider-failed", "React provider throws and rejects") { it.hostProviderFailed() },
      Scenario("restart", "Runtime restart: lines dropped, host providers survive") { it.restart() },
      Scenario("restart-in-provider", "Restart from a host provider React called") { it.restartInProvider() },
      Scenario("restart-in-listener", "Restart from a native listener of a React value") { it.restartInListener() },
      Scenario("restart-in-frame", "Restart from a host provider React called in an animation frame") { it.restartInFrame() },
      Scenario("first-entry-promise", "First entry: a Promise call from a background thread, before any other entry") { it.firstEntryPromise() },
      Scenario("restart-on-tap", "Restart from a host provider a React press handler called (needs a tap)") { it.restartOnTap() },
    )
  }

  /** Runs one scenario by id, or every scenario in order for `all`. */
  suspend fun run(id: String) {
    if (running) {
      DemoLog.line("$id SKIP another scenario is running")
      return
    }
    running = true
    try {
      val chosen = if (id == "all") ALL else ALL.filter { it.id == id }
      if (chosen.isEmpty()) DemoLog.line("$id FAIL unknown scenario")
      for (scenario in chosen) {
        home()
        scenario.run(this)
        home()
      }
      if (id == "all") DemoLog.line("all DONE ${chosen.size} scenarios")
    } finally {
      running = false
    }
  }

  // Navigation helpers

  /** Long enough for a pushed screen to mount and resume (and so become active). */
  private suspend fun settle(ms: Long = 1000) = pause(ms)

  private suspend fun push(fragment: androidx.fragment.app.Fragment, title: String) {
    activity.push(fragment, title)
    settle()
  }

  private suspend fun pop() {
    activity.supportFragmentManager.popBackStackImmediate()
    settle()
  }

  private suspend fun home() {
    val manager = activity.supportFragmentManager
    manager.fragments.filterIsInstance<androidx.fragment.app.DialogFragment>().forEach { it.dismissNow() }
    if (manager.backStackEntryCount > 0) {
      manager.popBackStackImmediate(null, androidx.fragment.app.FragmentManager.POP_BACK_STACK_INCLUSIVE)
      settle(500)
    }
  }

  private fun who(): String = attempt { Contracts.consume(Orders).whoAnswers() }

  /**
   * A host `void` call to a React provider: on the main thread it runs before it returns, so React's line is
   * already logged when the call returns, and a failure inside the provider throws at the call. From a background
   * thread it returns at once and runs on the main thread later.
   */
  suspend fun hostVoid() {
    val v = Verdict("host-void")
    push(Screens.orders("A"), "Orders A")
    val orders = Contracts.consume(Orders)
    var mark = DemoLog.lines.size
    val noted = attempt { orders.note("in order") }
    val ranFirst = DemoLog.lines.drop(mark).any { it.startsWith("note STEP screen:A received \"in order\"") }
    v.check(noted == "value:kotlin.Unit" && ranFirst, "note -> $noted, React ran it before the call returned: $ranFirst")
    val failed = attempt { orders.note("fail: on purpose") }
    v.check(failed == "error:providerFailed", "a failing note -> $failed")
    mark = DemoLog.lines.size
    val off = suspendCoroutine { caller ->
      Thread {
        val outcome = attempt { orders.note("off main"); "returned" }
        caller.resume("$outcome mainThread=${isMainThread()}")
      }.start()
    }
    val later = DemoLog.waitFor("note STEP screen:A received \"off main\"", mark, 2000)
    v.check(off == "value:returned mainThread=false" && later != null, "from a background thread -> $off, ran later on the main thread: ${later != null}")
    v.finish()
  }

  // Every member kind, host to React

  suspend fun hostCalls() {
    val v = Verdict("host-calls")
    push(Screens.orders("A"), "Orders A")
    val orders = Contracts.consume(Orders)
    v.check(who() == "value:screen:A", "whoAnswers sync -> ${who()}")
    val heard = mutableListOf<Double>()
    val subscription = orders.cartCount.addListener { heard.add(it) }
    val shown = attempt { orders.showOrder("A-42") }
    // showOrder changed React state; the new cart count is on the host when the call returns (same call).
    val sameCall = attempt { orders.cartCount.current }
    v.check(shown == "value:true", "showOrder sync -> $shown")
    v.check(sameCall == "value:1.0", "cartCount right after showOrder -> $sameCall")
    val summary = try {
      "value:${orders.summarize(ORDER)}"
    } catch (error: Exception) {
      "error:${reasonName(error)}"
    }
    v.check(summary == "value:OrderSummary(id=A-42, lines=2.0, label=A)", "summarize Promise struct -> $summary")
    val mark = DemoLog.lines.size
    val noted = attempt { orders.note("from the host") }
    val arrived = DemoLog.waitFor("note STEP screen:A", mark, 2000)
    v.check(noted == "value:kotlin.Unit" && arrived != null, "note void -> $noted, React saw it: ${arrived != null}")
    settle(500)
    v.check(heard.lastOrNull() == 1.0, "cartCount listener heard $heard")
    subscription.remove()
    v.finish()
  }

  // React to host (the checks run in React; their lines arrive through Journal)

  suspend fun reactChecks() {
    val mark = DemoLog.lines.size
    push(Screens.shop(run = true), "Shop")
    val v = Verdict("react-checks")
    for (id in listOf("react-calls", "react-provider-failed", "react-nobody", "mismatch", "react-loyalty")) {
      val line = DemoLog.waitFor("$id ", mark, 8000)
      v.check(line != null && !line.contains(" FAIL"), "$id: ${line?.drop(id.length + 1)?.take(4) ?: "no line"}")
      // A skipped row is not a pass: the verdict line names it.
      if (line?.startsWith("$id SKIP") == true) v.skip(id)
    }
    v.finish()
  }

  // The explicit form

  suspend fun explicitNamed() {
    val v = Verdict("explicit-named")
    val screen = Screens.orders("A")
    push(screen, "Orders A")
    v.check(attempt { screen.consume(Orders).whoAnswers() } == "value:screen:A", "explicit form answers screen:A")
    push(CoverFragment(), "Cover")
    val covered = attempt { screen.consume(Orders).whoAnswers() }
    v.check(covered == "value:screen:A", "explicit form reaches the covered screen -> $covered")
    v.finish()
  }

  suspend fun explicitNotProvided() {
    val v = Verdict("explicit-not-provided")
    val screen = Screens.plain()
    push(screen, "Plain")
    val result = attempt { screen.consume(Orders).whoAnswers() }
    v.check(result == "error:notProvidedHere", "explicit form to a screen that does not provide -> $result")
    v.check(who() == "value:module", "nobody named: the module-level line answers -> ${who()}")
    v.finish()
  }

  // The latest active screen answers

  /**
   * Two blocks under a full-screen native Activity keep their order when it closes (the same check as iOS).
   * Block A became active after block B.
   */
  suspend fun latestCover() {
    val v = Verdict("latest-cover")
    val screen = SideBySideFragment()
    push(screen, "Side by side")
    v.check(who() == "value:screen:B", "block B alone -> ${who()}")
    screen.addBlockA()
    settle()
    v.check(who() == "value:screen:A", "block A added later answers -> ${who()}")
    activity.startActivity(android.content.Intent(activity, CoverActivity::class.java))
    settle()
    v.check(who() == "value:module", "full-screen native cover over both -> ${who()}")
    CoverActivity.current?.finish()
    settle()
    v.check(who() == "value:screen:A", "cover dismissed: the order is kept -> ${who()}")
    v.finish()
  }

  suspend fun latestTwoActive() {
    val v = Verdict("latest-two-active")
    val screen = TwoBlocksFragment()
    push(screen, "Two blocks")
    v.check(who() == "value:screen:top", "one block -> ${who()}")
    screen.addBottom()
    settle()
    v.check(who() == "value:screen:bottom", "two active blocks, the later one answers -> ${who()}")
    screen.removeBottom()
    settle()
    v.check(who() == "value:screen:top", "bottom removed -> ${who()}")
    v.finish()
  }

  suspend fun latestPush() {
    val v = Verdict("latest-push")
    push(Screens.orders("A"), "Orders A")
    v.check(who() == "value:screen:A", "A shown -> ${who()}")
    push(Screens.orders("B"), "Orders B")
    v.check(who() == "value:screen:B", "B pushed over A -> ${who()}")
    pop()
    v.check(who() == "value:screen:A", "B popped -> ${who()}")
    v.finish()
  }

  suspend fun latestTabs() {
    val v = Verdict("latest-tabs")
    val tabs = TabsFragment()
    push(tabs, "Tabs")
    v.check(who() == "value:screen:A", "tab A -> ${who()}")
    tabs.select(1)
    settle()
    v.check(who() == "value:screen:B", "tab B -> ${who()}")
    tabs.select(0)
    settle()
    v.check(who() == "value:screen:A", "back to tab A -> ${who()}")
    v.finish()
  }

  suspend fun latestSheet() {
    val v = Verdict("latest-sheet")
    push(Screens.orders("A"), "Orders A")
    val native = NativeSheet()
    native.showNow(activity.supportFragmentManager, "NativeSheet")
    settle()
    v.check(who() == "value:screen:A", "native sheet over A: A stays active -> ${who()}")
    native.dismissNow()
    settle()
    val react = ReactSheet()
    react.showNow(activity.supportFragmentManager, "ReactSheet")
    settle()
    v.check(who() == "value:screen:B", "React sheet B over A: B is the latest active -> ${who()}")
    react.dismissNow()
    settle()
    v.check(who() == "value:screen:A", "sheet dismissed -> ${who()}")
    v.finish()
  }

  // The module-level fallback, and nobody provides

  suspend fun moduleFallback() {
    val v = Verdict("module-fallback")
    v.check(who() == "value:module", "no React screen open -> ${who()}")
    push(Screens.orders("A"), "Orders A")
    push(CoverFragment(), "Cover")
    v.check(who() == "value:module", "A covered by a native screen -> ${who()}")
    v.finish()
  }

  suspend fun nobodyProvides() {
    val v = Verdict("nobody-provides")
    val coupons = Contracts.consume(Coupons)
    val sync = attempt { coupons.apply("WELCOME") }
    val later = try {
      "value:${coupons.applyLater("WELCOME")}"
    } catch (error: Exception) {
      "error:${reasonName(error)}"
    }
    v.check(sync == "error:noProvider", "apply -> $sync")
    v.check(later == "error:noProvider", "applyLater -> $later")
    // The app decides: nobody provides coupons, so the host shows its own coupon form.
    if (sync == "error:noProvider") DemoLog.line("nobody-provides STEP the host falls back to its native coupon form")
    v.finish()
  }

  // Provider change

  suspend fun providerChange() {
    val v = Verdict("provider-change")
    val orders = Contracts.consume(Orders)
    val heard = mutableListOf<Double>()
    val subscription = try {
      orders.cartCount.addListener { heard.add(it) }
    } catch (error: Exception) {
      v.check(false, "addListener -> ${describe(error)}")
      null
    }
    v.check(attempt { orders.whoAnswers() } == "value:module", "held reference at home -> module")
    v.check(attempt { orders.cartCount.current } == "value:100.0", "cartCount at home -> ${attempt { orders.cartCount.current }}")
    push(Screens.orders("A"), "Orders A")
    v.check(attempt { orders.whoAnswers() } == "value:screen:A", "same reference with A open -> ${attempt { orders.whoAnswers() }}")
    v.check(attempt { orders.cartCount.current } == "value:0.0", "cartCount follows A -> ${attempt { orders.cartCount.current }}")
    pop()
    v.check(attempt { orders.whoAnswers() } == "value:module", "A closed -> ${attempt { orders.whoAnswers() }}")
    v.check(heard.takeLast(2) == listOf(0.0, 100.0), "listener followed: $heard")
    subscription?.remove()
    v.finish()
  }

  suspend fun hostSwap() {
    val v = Verdict("host-swap")
    push(Screens.shop(run = false), "Shop")
    val mark = DemoLog.lines.size
    try {
      HostContracts.shopProvision = Contracts.provide(Shop, HostContracts.altShop)
    } catch (error: Exception) {
      v.check(false, "provide the second Shop: ${describe(error)}")
    }
    val line = DemoLog.waitFor("host-swap STEP session=member-7", mark, 3000)
    v.check(line?.contains("translate=Basket") == true, "React's reference and session follow the new provider -> ${line ?: "no line"}")
    try {
      HostContracts.shopProvision = Contracts.provide(Shop, HostContracts.shop)
    } catch (error: Exception) {
      v.check(false, "provide the first Shop again: ${describe(error)}")
    }
    v.finish()
  }

  // Gate

  suspend fun coveredValue() {
    val v = Verdict("covered-value")
    val screen = Screens.orders("A")
    push(screen, "Orders A")
    val gauge = screen.consume(Gauge)
    attempt { gauge.mark() }
    push(CoverFragment(), "Cover")
    val start = HostContracts.ticker.count.value
    for (step in 1..100) HostContracts.ticker.count.set(start + step)
    settle(500)
    val whileCovered = attempt { gauge.report() }
    v.check(whileCovered.contains("renders=0.0"), "renders while covered -> $whileCovered")
    pop()
    val back = attempt { gauge.report() }
    v.check(back.contains("renders=1.0") && back.contains("lastSeen=${start + 100}"), "one render with the latest value on return -> $back")
    v.finish()
  }

  // Back button

  suspend fun backSync() {
    val v = Verdict("back-sync")
    val screen = Screens.editor()
    push(screen, "Editor")
    val handler = Contracts.consume(BackHandler)
    v.check(attempt { handler.unsaved.current } == "value:true", "unsaved before back")
    val first = activity.pressBack()
    // handleBack clears the draft; the commit that shows it also disables the editor's line (`enabled: unsaved`).
    // So when the call returns, nobody provides BackHandler any more: that is the proof the commit ran in the call.
    val after = attempt { handler.unsaved.current }
    v.check(first == "handled by React", "first back -> $first")
    v.check(after == "error:noProvider", "line disabled when handleBack returns (the draft is gone) -> $after")
    val explicit = attempt { screen.consume(BackHandler).handleBack() }
    v.check(explicit == "error:notProvidedHere", "explicit form once disabled -> $explicit")
    val second = activity.pressBack()
    settle(500)
    v.check(second == "nobody answers" && activity.topFragment() !== screen, "second back closes natively -> $second")
    v.finish()
  }

  // Threads

  suspend fun threadSync() {
    val v = Verdict("thread-sync")
    push(Screens.orders("A"), "Orders A")
    val result = suspendCoroutine { caller ->
      Thread {
        val outcome = attempt { Contracts.consume(Orders).whoAnswers() }
        caller.resume("$outcome mainThread=${isMainThread()}")
      }.start()
    }
    v.check(result == "error:wrongThread mainThread=false", "sync call off the main thread -> $result")
    v.check(who() == "value:screen:A", "the app is still alive and answers -> ${who()}")
    v.finish()
  }

  suspend fun threadPromise() {
    val v = Verdict("thread-promise")
    push(Screens.orders("A"), "Orders A")
    val (result, startedOnMain) = fromBackgroundThread { Contracts.consume(Orders).summarize(ORDER) }
    val text = result.fold({ "value:${it.label}" }, { "error:${reasonName(it)}" })
    v.check(text == "value:A" && !startedOnMain, "Promise call started on a background thread -> $text startedOnMain=$startedOnMain")
    v.finish()
  }

  // Failures

  suspend fun hostProviderFailed() {
    val v = Verdict("host-provider-failed")
    push(Screens.orders("A"), "Orders A")
    val orders = Contracts.consume(Orders)
    try {
      orders.failNow("boom")
      v.check(false, "failNow answered")
    } catch (error: Exception) {
      v.check(reasonName(error) == "providerFailed" && describe(error).contains("boom"), "failNow -> ${describe(error)}")
    }
    try {
      orders.failLater("boom")
      v.check(false, "failLater answered")
    } catch (error: Exception) {
      v.check(reasonName(error) == "providerFailed" && describe(error).contains("boom"), "failLater -> ${describe(error)}")
    }
    v.finish()
  }

  // Restart

  suspend fun restart() {
    val v = Verdict("restart")
    val orders = Contracts.consume(Orders)
    val loyalty = Contracts.consume(Loyalty)
    v.check(attempt { orders.whoAnswers() } == "value:module", "module line before restart")
    // Give the module-level React state something to lose: one redeem adds 10 to the 120 points it starts with.
    val redeemed = try {
      "value:${loyalty.redeem("BEFORE-RESTART")}"
    } catch (error: Exception) {
      "error:${reasonName(error)}"
    }
    v.check(redeemed != "value:120.0" && redeemed.startsWith("value:"), "redeem before restart -> $redeemed")
    val generation = BrownfieldRuntime.generation
    BrownfieldRuntime.restart()
    // Outside JavaScript, restart() destroys the runtime and boots again before it returns: the generation moved on,
    // and the old runtime's lines no longer answer (the redeemed points are gone; the module line may already be new).
    val during = attempt { orders.whoAnswers() }
    val pointsDuring = attempt { loyalty.points.current }
    v.check(
      BrownfieldRuntime.generation > generation && during in listOf("error:runtimeGone", "error:noProvider", "value:module") &&
        pointsDuring != redeemed,
      "right after restart -> generation $generation->${BrownfieldRuntime.generation}, $during, points $pointsDuring",
    )
    var again = during
    repeat(50) {
      if (again != "value:module") {
        settle(200)
        again = attempt { orders.whoAnswers() }
      }
    }
    v.check(again == "value:module", "the new runtime's module line answers -> $again")
    val points = attempt { loyalty.points.current }
    v.check(points == "value:120.0", "the old runtime's lines are gone: points start over -> $points")
    val hostLine = attempt { Contracts.consume(Shop).translate("cart.title") }
    v.check(hostLine == "value:Cart", "the host's Shop provider survived -> $hostLine")
    v.finish()
  }

  /** Waits for a runtime newer than [generation]; returns the generation then. */
  private suspend fun newRuntime(generation: Long): Long {
    repeat(50) { if (BrownfieldRuntime.generation <= generation) settle(200) }
    return BrownfieldRuntime.generation
  }

  /**
   * The checks of a restart called inside a JavaScript call: it was called (the stack read as inside JavaScript), it
   * returned before the runtime changed, the runtime was still the old one when the JavaScript call had returned,
   * and a new runtime came later. Returns the generation before the restart.
   */
  private fun checkDeferred(v: Verdict, call: RestartCall?, entry: String, generationAfterTheCall: Long?): Long {
    v.check(call != null, "$entry -> ${if (call == null) "never" else "native frames ${call.nativeFrames}"}")
    v.check(
      call?.called == true,
      "the stack reads as inside JavaScript, so restart() was called -> ${call?.called}" +
        if (call?.called == false) " (not called: the base would destroy the runtime under the running JavaScript)" else "",
    )
    v.check(call?.deferred == true, "restart() returned before the runtime changed -> deferred=${call?.deferred}")
    val generation = call?.generation ?: BrownfieldRuntime.generation
    if (generationAfterTheCall != null) {
      v.check(generationAfterTheCall == generation, "still generation $generation once the JavaScript call returned -> $generationAfterTheCall")
    }
    return generation
  }

  // Restart from inside a JavaScript call: restart() returns at once and the runtime is replaced on the next
  // main-looper turn. Each scenario enters JavaScript another way, and the PASS line lists the native frames.

  /** React's checks call the host's `Shop.trackEvent` (void); that Kotlin implementation calls restart(). */
  suspend fun restartInProvider() {
    val v = Verdict("restart-in-provider")
    val shop = RestartingShop(HostContracts.shop)
    try {
      HostContracts.shopProvision = Contracts.provide(Shop, shop)
    } catch (error: Exception) {
      v.check(false, "provide the restarting Shop: ${describe(error)}")
    }
    val mark = DemoLog.lines.size
    push(Screens.shop(run = true), "Shop") // React's checks call the host's trackEvent
    repeat(40) { if (shop.restart == null) settle(200) }
    val call = shop.restart
    val generation = checkDeferred(v, call, "React called trackEvent", null)
    val after = newRuntime(generation)
    v.check(after > generation, "a new runtime -> generation $generation->$after")
    // The shop screen comes back in the new runtime and runs React's checks again: a line logged by the new runtime.
    var again: String? = null
    repeat(40) {
      if (again == null) {
        again = DemoLog.lines.indices.drop(mark)
          .firstOrNull { DemoLog.lines[it].startsWith("react-calls ") && DemoLog.generations[it] > generation }
          ?.let { DemoLog.lines[it] }
        if (again == null) settle(200)
      }
    }
    v.check(again?.startsWith("react-calls PASS") == true, "the screen is live again: React's checks ran -> ${again ?: "no line"}")
    try {
      HostContracts.shopProvision = Contracts.provide(Shop, HostContracts.shop)
    } catch (error: Exception) {
      v.check(false, "provide the first Shop again: ${describe(error)}")
    }
    v.finish()
  }

  /** The host's own sync call `showOrder` makes React push a new cart count; the native listener calls restart(). */
  suspend fun restartInListener() {
    val v = Verdict("restart-in-listener")
    push(Screens.orders("A"), "Orders A")
    val orders = Contracts.consume(Orders)
    var call: RestartCall? = null
    val subscription = orders.cartCount.addListener { if (call == null) call = RestartCall.now() }
    val shown = attempt { orders.showOrder("A-42") }
    val generationAfterTheCall = BrownfieldRuntime.generation
    v.check(shown == "value:true", "showOrder answered inside the old runtime -> $shown")
    val generation = checkDeferred(v, call, "the listener heard the change inside the call", generationAfterTheCall)
    val after = newRuntime(generation)
    var again = who()
    repeat(25) { if (again != "value:screen:A") { settle(200); again = who() } }
    v.check(after > generation && again == "value:screen:A", "a new runtime, screen A live again -> generation $generation->$after, $again")
    subscription.remove()
    v.finish()
  }

  /**
   * No host call is on the stack: React writes a line from `requestAnimationFrame`, so JavaScript is entered from
   * the platform's frame callback, and the host's `Journal.write` calls restart() inside it.
   */
  suspend fun restartInFrame() {
    val v = Verdict("restart-in-frame")
    push(Screens.orders("A"), "Orders A")
    val trigger = "frame STEP screen:A restart-in-frame"
    HostContracts.journal.restart = null
    HostContracts.journal.restartOn = trigger
    val mark = DemoLog.lines.size
    val noted = attempt { Contracts.consume(Orders).note("frame:restart-in-frame") }
    val heardInsideNote = DemoLog.lines.drop(mark).any { it.startsWith(trigger) }
    v.check(noted == "value:kotlin.Unit" && !heardInsideNote, "note scheduled the frame and returned -> $noted, line written inside note: $heardInsideNote")
    repeat(25) { if (HostContracts.journal.restart == null) settle(200) }
    HostContracts.journal.restartOn = null
    val generation = checkDeferred(v, HostContracts.journal.restart, "React wrote the line from the frame callback", null)
    val after = newRuntime(generation)
    var again = who()
    repeat(25) { if (again != "value:screen:A") { settle(200); again = who() } }
    v.check(after > generation && again == "value:screen:A", "a new runtime, screen A live again -> generation $generation->$after, $again")
    v.finish()
  }

  /**
   * A real tap: the press handler of the screen's "Restart from a tap" button writes a line through `Journal.write`,
   * and that host provider calls restart() inside the JavaScript call. Waits up to 60 s for the tap, which a person
   * or `adb shell input tap` delivers.
   */
  suspend fun restartOnTap() {
    val v = Verdict("restart-on-tap")
    push(Screens.orders("T"), "Orders T")
    val trigger = "tap STEP screen:T restart-on-tap"
    HostContracts.journal.restart = null
    HostContracts.journal.restartOn = trigger
    DemoLog.line("restart-on-tap STEP waiting for a tap on \"Restart from a tap\"")
    repeat(300) { if (HostContracts.journal.restart == null) settle(200) }
    HostContracts.journal.restartOn = null
    val generation = checkDeferred(v, HostContracts.journal.restart, "the press handler wrote its line", null)
    val after = newRuntime(generation)
    var again = who()
    repeat(25) { if (again != "value:screen:T") { settle(200); again = who() } }
    v.check(after > generation && again == "value:screen:T", "a new runtime, screen T live again -> generation $generation->$after, $again")
    v.finish()
  }

  /**
   * The Promise call `FirstEntryProbe` made at launch, from a background thread, as the process's first entry into
   * the library: it resolves with the module-level React provider's answer (`Orders` is documented "Any thread").
   */
  suspend fun firstEntryPromise() {
    val v = Verdict("first-entry-promise")
    v.check(FirstEntryProbe.enteredFirst, "the background call was made before the host's providers and the runtime -> ${FirstEntryProbe.enteredFirst}")
    repeat(50) { if (FirstEntryProbe.outcome == null) settle(200) }
    val outcome = FirstEntryProbe.outcome
    v.check(outcome?.startsWith("value:") == true && outcome.contains("label=module"), "it resolved with React's answer -> $outcome")
    v.finish()
  }
}
