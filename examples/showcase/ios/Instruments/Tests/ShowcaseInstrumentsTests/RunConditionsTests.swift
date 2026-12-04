import ShowcaseInstruments
import XCTest

final class RunConditionsTests: XCTestCase {
  private struct Fields: Decodable {
    var buildConfiguration: RunConditions.BuildConfiguration?
    var bundleSource: RunConditions.BundleSource?
    var isSimulator: Bool?
    var lowPowerMode: Bool?
    var thermalState: RunConditions.ThermalState?
  }
  private struct File: Decodable {
    struct Case: Decodable { let name: String; let change: Fields; let reasons: [RunConditions.NotRepresentativeReason] }
    let base: Fields
    let cases: [Case]
  }

  private func conditions(_ base: Fields, _ change: Fields) -> RunConditions {
    RunConditions(
      deviceModel: "fixture", osVersion: "0",
      buildConfiguration: change.buildConfiguration ?? base.buildConfiguration!,
      bundleSource: change.bundleSource ?? base.bundleSource!,
      refreshRateHz: 120, lowPowerMode: change.lowPowerMode ?? base.lowPowerMode!,
      thermalState: change.thermalState ?? base.thermalState!,
      isSimulator: change.isSimulator ?? base.isSimulator!)
  }

  func testNotRepresentativeRule() throws {
    let file = try Fixtures.load("conditions", as: File.self)
    for item in file.cases {
      let result = conditions(file.base, item.change)
      XCTAssertEqual(result.notRepresentativeReasons, item.reasons, item.name)
      XCTAssertEqual(result.isRepresentative, item.reasons.isEmpty, item.name)
    }
  }

  func testConditionsSurviveEncoding() throws {
    var original = conditions(Fields(buildConfiguration: .release, bundleSource: .embedded, isSimulator: false,
                                     lowPowerMode: false, thermalState: .fair), Fields())
    original.itemCount = 500
    original.cellType = "image"
    let decoded = try JSONDecoder().decode(RunConditions.self, from: JSONEncoder().encode(original))
    XCTAssertEqual(decoded, original)
  }
}
