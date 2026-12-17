package dev.nitroui.brownfield.example.contract.android

import android.os.Handler
import android.os.Looper
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.Continuation
import kotlin.coroutines.ContinuationInterceptor
import kotlin.coroutines.CoroutineContext
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.resume
import kotlin.coroutines.startCoroutine
import kotlin.coroutines.suspendCoroutine

// The scenarios are suspend functions run on the main thread with the standard library alone (no kotlinx), the
// same choice the contract library made.

val mainHandler = Handler(Looper.getMainLooper())

fun isMainThread(): Boolean = Looper.myLooper() == Looper.getMainLooper()

/** Resumes every continuation on the main thread. */
object MainThread : AbstractCoroutineContextElement(ContinuationInterceptor), ContinuationInterceptor {
  override fun <T> interceptContinuation(continuation: Continuation<T>): Continuation<T> =
    object : Continuation<T> {
      override val context: CoroutineContext = continuation.context

      override fun resumeWith(result: Result<T>) {
        if (isMainThread()) continuation.resumeWith(result) else mainHandler.post { continuation.resumeWith(result) }
      }
    }
}

/** Starts [block] on the main thread; a failure is logged, never thrown. */
fun launchOnMain(block: suspend () -> Unit) {
  block.startCoroutine(
    Continuation(MainThread) { result -> result.exceptionOrNull()?.let { DemoLog.line("runner FAIL ${describe(it)}") } }
  )
}

suspend fun pause(ms: Long) = suspendCoroutine { continuation -> mainHandler.postDelayed({ continuation.resume(Unit) }, ms) }

/**
 * Runs [block] as a coroutine started on a new background thread, with no dispatcher of its own, and returns its
 * result (or failure) to the caller on the main thread. `startedOnMain` says where it started.
 */
suspend fun <T> fromBackgroundThread(block: suspend () -> T): Pair<Result<T>, Boolean> = suspendCoroutine { caller ->
  Thread {
    val startedOnMain = isMainThread()
    block.startCoroutine(Continuation(EmptyCoroutineContext) { result -> caller.resume(result to startedOnMain) })
  }.start()
}
