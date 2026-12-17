package dev.nitroui.brownfield.example.contract.android

import android.util.Log
import nitroui.brownfield.BrownfieldRuntime
import nitroui.brownfield.contract.ContractException

/**
 * The one log of the app: every line goes to logcat (tag `ContractDemo`, text `[contract-demo] <line>`) and to the
 * home screen. A result line is `<scenario> PASS|FAIL|SKIP <detail>`; `STEP` lines are progress. React's lines arrive
 * through the `Journal` contract and are logged the same way. Main thread only.
 */
object DemoLog {
  const val TAG = "ContractDemo"
  const val PREFIX = "[contract-demo]"
  val lines = mutableListOf<String>()

  /** The runtime generation when each line of [lines] was logged. */
  val generations = mutableListOf<Long>()
  var onLine: ((String) -> Unit)? = null

  fun line(text: String) {
    Log.i(TAG, "$PREFIX $text")
    lines.add(text)
    generations.add(BrownfieldRuntime.generation)
    onLine?.invoke(text)
  }

  /** Waits until a line starting with [start] is logged after line number [after]; returns it, or null on timeout. */
  suspend fun waitFor(start: String, after: Int, timeoutMs: Long = 5000): String? {
    val deadline = System.currentTimeMillis() + timeoutMs
    while (System.currentTimeMillis() < deadline) {
      lines.drop(after).firstOrNull { it.startsWith(start) }?.let { return it }
      pause(100)
    }
    return null
  }
}

/** The checks of one scenario; [finish] writes its single result line. */
class Verdict(private val id: String) {
  private var ok = true
  private val notes = mutableListOf<String>()

  init {
    DemoLog.line("$id STEP start")
  }

  fun check(condition: Boolean, note: String) {
    ok = ok && condition
    notes.add(if (condition) note else "MISSED $note")
  }

  private val skipped = mutableListOf<String>()

  /** A row that did not run: the result line names it, so a PASS never claims it. */
  fun skip(row: String) {
    skipped.add(row)
  }

  fun finish() {
    val skips = if (skipped.isEmpty()) "" else "skipped: ${skipped.joinToString(", ")}; "
    DemoLog.line("$id ${if (ok) "PASS" else "FAIL"} $skips${notes.joinToString("; ")}")
  }
}

/** The name of a failure as the scenarios compare it, spelled like Swift's cases (`noProvider`), or `other`. */
fun reasonName(error: Throwable): String =
  if (error is ContractException) error.reason::class.simpleName!!.replaceFirstChar { it.lowercase() } else "other(${error.javaClass.simpleName})"

fun describe(error: Throwable): String = if (error is ContractException) "${reasonName(error)} ${error.message}" else error.toString()

/** `value:<v>` or `error:<reason>`: one string per call, so a scenario can compare outcomes of any type. */
inline fun attempt(body: () -> Any?): String =
  try {
    "value:${body()}"
  } catch (error: Exception) {
    "error:${reasonName(error)}"
  }
