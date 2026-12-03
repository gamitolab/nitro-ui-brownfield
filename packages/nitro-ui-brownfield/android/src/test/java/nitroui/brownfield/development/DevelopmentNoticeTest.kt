package nitroui.brownfield.development

import org.junit.Assert.assertEquals
import org.junit.Test

/** The notice shown when the dev server did not answer. Command in src/test/README.md. */
class DevelopmentNoticeTest {
  @Test fun aCauseThatEndsInAFullStopDoesNotDoubleIt() =
    assertEquals(
      "The dev server localhost:8092 did not answer: Could not connect to the server. Showing the app's embedded content.",
      DevelopmentOverlay.noticeText("localhost:8092", "Could not connect to the server."),
    )

  @Test fun aCauseWithoutAFullStopGetsOne() =
    assertEquals(
      "The dev server localhost:8092 did not answer: no answer within 2000 ms. Showing the app's embedded content.",
      DevelopmentOverlay.noticeText("localhost:8092", "no answer within 2000 ms"),
    )
}
