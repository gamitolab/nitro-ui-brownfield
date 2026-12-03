package nitroui.brownfield.development

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import nitroui.brownfield.development.DevelopmentServerSource.Origin
import nitroui.brownfield.development.DevelopmentServerSource.Resolution

/** Where a development build finds its dev server. Command in src/test/README.md. */
class DevelopmentServerSourceTest {
  private val pairing = "http://127.0.0.1:8093"
  private val recorded = "http://localhost:8093"

  @Test fun thePairingFileWinsOverTheRecordedURL() =
    assertEquals(Resolution.Server(pairing, Origin.PAIRING_FILE), DevelopmentServerSource.resolve(pairing, recorded))

  @Test fun aPairingOfOffStillMeansNoServer() =
    assertEquals(Resolution.None, DevelopmentServerSource.resolve("off\n", recorded))

  @Test fun anEmptyPairingFallsThroughToTheRecordedURL() =
    assertEquals(Resolution.Server(recorded, Origin.RECORDED), DevelopmentServerSource.resolve(" \n", recorded))

  @Test fun withoutAPairingTheRecordedURLWithoutItsTrailingSlash() =
    assertEquals(Resolution.Server(recorded, Origin.RECORDED), DevelopmentServerSource.resolve(null, "$recorded/\n"))

  @Test fun nothingStoredMeansNoServer() = assertEquals(Resolution.None, DevelopmentServerSource.resolve(null, null))

  @Test fun anEmptyRecordedValueMeansNoServer() = assertEquals(Resolution.None, DevelopmentServerSource.resolve(null, "\n"))

  @Test fun anInvalidPairingStopsTheSearch() =
    assertEquals(Resolution.Invalid("nonsense", Origin.PAIRING_FILE), DevelopmentServerSource.resolve("nonsense", recorded))

  @Test fun anInvalidRecordedURLIsReported() =
    assertEquals(Resolution.Invalid("ftp://x", Origin.RECORDED), DevelopmentServerSource.resolve(null, "ftp://x"))

  @Test fun theRecordedAssetIsTheOneRnbPackageWrites() =
    assertEquals("nitro-ui-brownfield/dev-server", DevelopmentServerSource.RECORDED_ASSET)

  @Test fun theIdentityScriptSetsTheGlobalWithJSONEscapedValues() =
    assertEquals(
      "globalThis.__nitroUIDevIdentity = {\"app\":\"dev.nitroui.brownfield.delivery.android\",\"device\":\"Google \\\"sdk\\\"\\n\\\\x\"}; ",
      DevelopmentServerSource.identityScript("dev.nitroui.brownfield.delivery.android", "Google \"sdk\"\n\\x"),
    )

  @Test fun theIdentityScriptStaysOnOneLine() =
    assertFalse(DevelopmentServerSource.identityScript("a\nb", "c\rd e").any { it == '\n' || it == '\r' || it == ' ' })
}
