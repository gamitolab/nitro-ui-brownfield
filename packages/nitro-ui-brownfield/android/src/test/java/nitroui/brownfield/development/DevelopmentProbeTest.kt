package nitroui.brownfield.development

import java.net.ServerSocket
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The short check before the dev server loader. Command in src/test/README.md. */
class DevelopmentProbeTest {
  private fun timed(server: String, bound: Int = DevelopmentProbe.BOUND_MS): Pair<DevelopmentProbe.Outcome, Long> {
    val started = System.nanoTime()
    val outcome = DevelopmentProbe.check(server, bound)
    return outcome to (System.nanoTime() - started) / 1_000_000
  }

  /** A listener that accepts one connection and never answers. */
  private fun silent(listener: ServerSocket) =
    thread(isDaemon = true) { runCatching { listener.accept().use { Thread.sleep(10_000) } } }

  @Test fun theBoundIsTwoSeconds() = assertEquals(2_000, DevelopmentProbe.BOUND_MS)

  @Test fun anyHttpAnswerEvenA404CountsAsTheServerAnswering() {
    ServerSocket(0).use { listener ->
      thread(isDaemon = true) {
        listener.accept().use { socket ->
          socket.getInputStream().read(ByteArray(4096))
          socket.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        }
      }
      assertEquals(DevelopmentProbe.Outcome.Answered, timed("http://127.0.0.1:${listener.localPort}").first)
    }
  }

  @Test fun aRefusedPortIsNoAnswerWithItsCauseLongBeforeTheBound() {
    val port = ServerSocket(0).use { it.localPort } // free now, so the connection is refused
    val (outcome, milliseconds) = timed("http://127.0.0.1:$port")
    assertTrue("$outcome", outcome is DevelopmentProbe.Outcome.NoAnswer)
    val cause = (outcome as DevelopmentProbe.Outcome.NoAnswer).cause
    assertFalse(cause, cause.startsWith("no answer within"))
    assertTrue("before the bound: $milliseconds ms", milliseconds < 1_000)
  }

  @Test fun aListenerThatNeverAnswersEndsAtTheBoundInTotal() {
    // Connect and read timeouts alone would add up to twice the bound; the probe has one deadline.
    ServerSocket(0).use { listener ->
      silent(listener)
      val (outcome, milliseconds) = timed("http://127.0.0.1:${listener.localPort}", bound = 500)
      assertEquals(DevelopmentProbe.Outcome.NoAnswer("no answer within 500 ms"), outcome)
      assertTrue("at the bound, in total: $milliseconds ms", milliseconds in 480..1_500)
    }
  }

  @Test fun theDefaultBoundAppliesInTotal() {
    ServerSocket(0).use { listener ->
      silent(listener)
      val (outcome, milliseconds) = timed("http://127.0.0.1:${listener.localPort}")
      assertEquals(DevelopmentProbe.Outcome.NoAnswer("no answer within 2000 ms"), outcome)
      assertTrue("at the bound, in total: $milliseconds ms", milliseconds in 1_980..3_000)
    }
  }

  @Test fun anEarlyCloseExplainsThatTheServerMayNotBeRunning() =
    assertEquals(
      "the connection closed without an answer (is the dev server running?)",
      DevelopmentProbe.describe(java.io.EOFException()),
    )
}
