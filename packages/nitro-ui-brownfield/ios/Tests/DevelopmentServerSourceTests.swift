// Unit tests of where a development build finds its dev server. Run with the command in
// ios/Tests/README.md. The whole file sits behind NUIB_UNIT_TESTS, which only the test target defines: a manifest
// that compiled all of ios/ into the core would get nothing from it (nuib package's excludes ios/Tests as well).
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import XCTest

@testable import NitroBrownfieldCore

final class DevelopmentServerSourceTests: XCTestCase {
  private typealias Source = DevelopmentServerSource
  private let argument = "http://10.0.0.5:8091"
  private let pairing = "http://127.0.0.1:8092"
  private let recorded = "http://localhost:8091"

  // MARK: Precedence: launch argument, then the pairing file, then the recorded URL.

  func testTheLaunchArgumentWins() {
    XCTAssertEqual(
      Source.resolve(argument: argument, pairingFile: pairing, recorded: recorded),
      .server(URL(string: argument)!, .argument))
  }

  func testAnArgumentOfOffMeansNoServerWhateverElseIsStored() {
    XCTAssertEqual(Source.resolve(argument: "off", pairingFile: pairing, recorded: recorded), .none)
  }

  func testWithoutAnArgumentThePairingFileWins() {
    XCTAssertEqual(
      Source.resolve(argument: nil, pairingFile: pairing, recorded: recorded),
      .server(URL(string: pairing)!, .pairingFile))
  }

  func testAPairingOfOffStillMeansNoServer() {
    XCTAssertEqual(Source.resolve(argument: nil, pairingFile: "off\n", recorded: recorded), .none)
  }

  func testAnEmptyPairingFileFallsThroughToTheRecordedURL() {
    XCTAssertEqual(
      Source.resolve(argument: nil, pairingFile: " \n", recorded: recorded),
      .server(URL(string: recorded)!, .recorded))
  }

  func testAnEmptyArgumentFallsThrough() {
    XCTAssertEqual(
      Source.resolve(argument: "", pairingFile: nil, recorded: recorded),
      .server(URL(string: recorded)!, .recorded))
  }

  func testWithoutAPairingTheRecordedURL() {
    XCTAssertEqual(
      Source.resolve(argument: nil, pairingFile: nil, recorded: recorded),
      .server(URL(string: recorded)!, .recorded))
  }

  func testNothingStoredMeansNoServer() {
    XCTAssertEqual(Source.resolve(argument: nil, pairingFile: nil, recorded: nil), .none)
  }

  func testAnInvalidArgumentStopsTheSearch() {
    XCTAssertEqual(
      Source.resolve(argument: "ftp://x", pairingFile: pairing, recorded: recorded), .invalid("ftp://x", .argument))
  }

  func testAnInvalidPairingFileStopsTheSearch() {
    XCTAssertEqual(
      Source.resolve(argument: nil, pairingFile: "nonsense", recorded: recorded), .invalid("nonsense", .pairingFile))
  }

  func testAnInvalidRecordedURLIsReported() {
    XCTAssertEqual(Source.resolve(argument: nil, pairingFile: nil, recorded: "garbage"), .invalid("garbage", .recorded))
  }

  // MARK: The recorded URL: key NitroUIBrownfieldDevServerURL in the framework's Info.plist, and only a framework's.

  private var scratch: URL!

  override func setUpWithError() throws {
    scratch = FileManager.default.temporaryDirectory.appendingPathComponent("nuib-source-tests-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: scratch)
  }

  private func bundle(named name: String, plist: [String: Any]) throws -> Bundle {
    let directory = scratch.appendingPathComponent(name)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
    try data.write(to: directory.appendingPathComponent("Info.plist"))
    return try XCTUnwrap(Bundle(url: directory))
  }

  private let info: [String: Any] = ["CFBundleIdentifier": "dev.nitroui.brownfield.delivery.core", "NitroUIBrownfieldVariant": "dev"]

  func testTheRecordedKeyIsTheOneRnbPackageWrites() {
    XCTAssertEqual(Source.recordedKey, "NitroUIBrownfieldDevServerURL")
  }

  func testAFrameworksInfoPlistKeyIsRead() throws {
    let framework = try bundle(named: "NitroBrownfield.framework", plist: info.merging(["NitroUIBrownfieldDevServerURL": recorded]) { $1 })
    XCTAssertEqual(Source.recordedURL(in: framework), recorded)
  }

  func testAFrameworkWithoutTheKeyRecordsNothing() throws {
    XCTAssertNil(Source.recordedURL(in: try bundle(named: "Plain.framework", plist: info)))
  }

  func testTheAppsOwnInfoPlistIsNotRead() throws {
    // A source build links the core into the app, whose Info.plist is not a place the URL is recorded.
    let app = try bundle(named: "Host.app", plist: info.merging(["NitroUIBrownfieldDevServerURL": recorded]) { $1 })
    XCTAssertNil(Source.recordedURL(in: app))
  }

  // MARK: Identity script, on the dev client's first line.

  func testTheIdentityScriptSetsTheGlobalWithJSONEscapedValues() {
    XCTAssertEqual(
      Source.identityScript(app: "dev.nitroui.brownfield.delivery.host", device: "NUIB \"Delivery\" 2 (simulator)"),
      #"globalThis.__nitroUIDevIdentity = {"app":"dev.nitroui.brownfield.delivery.host","device":"NUIB \"Delivery\" 2 (simulator)"}; "#)
  }

  func testTheIdentityScriptStaysOnOneLine() {
    XCTAssertFalse(Source.identityScript(app: "a\nb", device: "c\rd").contains(where: \.isNewline))
  }
}
#endif
