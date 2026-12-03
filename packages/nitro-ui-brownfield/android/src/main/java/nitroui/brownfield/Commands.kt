package nitroui.brownfield

import android.os.Handler
import android.os.Looper

/**
 * Runs the library's transitions and defers the app's commands that arrive while one is in
 * progress. Main thread only.
 *
 * State and report callbacks ([SurfaceHostListener], [BrownfieldRuntimeListener]) are delivered
 * synchronously, in order, from inside the transition that caused them. A command the app issues
 * while a transition runs (`retry`, `close`, `updateProps` or placing a host so it opens; `restart`
 * or `configure` on the runtime) does not run inside it: it is queued and runs on the next
 * main-looper turn, in call order. A command issued while earlier ones still wait also queues, so
 * call order holds. Commands that a deferred command's own callbacks issue run one turn later
 * again, so a `retry()` from `onSurfaceStateChanged(failed)` retries once per turn with a flat stack.
 */
internal object Commands {
  private var depth = 0
  private val queue = ArrayDeque<() -> Unit>()
  private var drainScheduled = false
  private val main by lazy { Handler(Looper.getMainLooper()) }

  /** True while a library transition (or a command) runs on the main thread. */
  val inTransition: Boolean
    get() = depth > 0

  /** Runs [body] as a library transition: commands issued while it runs are deferred. */
  fun <T> transition(body: () -> T): T {
    depth += 1
    try {
      return body()
    } finally {
      depth -= 1
    }
  }

  /** Runs an app command now, or queues it for the next main-looper turn when a transition runs or commands wait. */
  fun run(command: () -> Unit) {
    if (depth == 0 && queue.isEmpty()) transition(command) else enqueue(command)
  }

  /** Queues [command] for the next main-looper turn, whatever runs now. */
  fun enqueue(command: () -> Unit) {
    queue.addLast(command)
    if (drainScheduled) return
    drainScheduled = true
    main.post(::drain)
  }

  /** Runs the commands queued before this turn; commands they issue wait for the next one. */
  private fun drain() {
    drainScheduled = false
    val batch = queue.toList()
    queue.clear()
    for (command in batch) {
      // A posted message must never take the app down; contract errors were thrown at call time.
      try {
        transition(command)
      } catch (error: Exception) {
        BrownfieldLog.w("[brownfield] a deferred command threw: $error")
      }
    }
  }
}
