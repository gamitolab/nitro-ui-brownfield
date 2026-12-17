import Foundation
import XCTest
@testable import NitroBrownfieldContract

/// The generated adapters' entry check.
@MainActor
final class AdapterThreadTests: XCTestCase {
  func test_T2_requireMain_offTheMainThread_throwsWrongThread_andOnItPasses() async throws {
    let env = Env()
    let provision = try env.react("r", scope: nil)
    XCTAssertNoThrow(try ContractCore.requireMain(Greeter.self, member: "greet"))
    let reasons = await Task.detached { () -> [String] in
      var out: [String] = []
      for check in [{ try ContractCore.requireMain(Greeter.self, member: "greet") }, { try ContractCore.requireMain(provision, member: "withdraw") }] {
        do { try check(); out.append("passed") } catch let error as ContractError { out.append("\(error.contract).\(error.member ?? "-") \(error.reason)") } catch { out.append("other") }
      }
      return out
    }.value
    XCTAssertEqual(reasons, ["Greeter.greet wrongThread", "Greeter.withdraw wrongThread"])
  }
}
