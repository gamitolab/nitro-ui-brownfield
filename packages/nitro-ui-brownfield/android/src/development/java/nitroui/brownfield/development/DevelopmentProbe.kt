package nitroui.brownfield.development

import androidx.annotation.RestrictTo
import java.io.EOFException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * The short check before the dev server loader: one HTTP request with one bound for all of it. The loader itself
 * waits up to 8 s for `client.js` and 60 s for `app.js`, which an app without a server must never wait.
 */
@RestrictTo(RestrictTo.Scope.LIBRARY)
internal object DevelopmentProbe {
  /** The whole probe: connection, request and answer. */
  const val BOUND_MS = 2_000

  sealed interface Outcome {
    /** The server answered, with any HTTP status. */
    data object Answered : Outcome

    data class NoAnswer(val cause: String) : Outcome
  }

  private val requests = Executors.newCachedThreadPool { runnable -> Thread(runnable, "nuib-dev-probe").apply { isDaemon = true } }

  /** Blocks for at most [bound] ms; call it off the main thread. */
  fun check(server: String, bound: Int = BOUND_MS): Outcome {
    val connection = URL(server).openConnection() as HttpURLConnection
    // Each timeout alone may reach the bound and they add up, so the future below is the one deadline.
    connection.connectTimeout = bound
    connection.readTimeout = bound
    connection.requestMethod = "HEAD"
    connection.useCaches = false
    val request = requests.submit<Outcome> {
      try {
        connection.responseCode
        Outcome.Answered
      } catch (error: java.net.SocketTimeoutException) {
        Outcome.NoAnswer("no answer within $bound ms")
      } catch (error: Exception) {
        Outcome.NoAnswer(describe(error))
      } finally {
        connection.disconnect()
      }
    }
    return try {
      request.get(bound.toLong(), TimeUnit.MILLISECONDS)
    } catch (_: TimeoutException) {
      request.cancel(true)
      connection.disconnect()
      Outcome.NoAnswer("no answer within $bound ms")
    }
  }

  /** The cause for the notice: the exception's own message, which names what failed. */
  fun describe(error: Throwable): String {
    val message = error.message?.trim()?.trimEnd('.')
    return when {
      // `adb reverse` without a server closes the connection at once; HttpURLConnection then throws with no message.
      error is EOFException || error.cause is EOFException -> "the connection closed without an answer (is the dev server running?)"
      message.isNullOrEmpty() -> error.javaClass.simpleName
      else -> message
    }
  }
}
