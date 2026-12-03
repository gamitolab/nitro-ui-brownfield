// Unit tests of the short check before the dev server loader. Run with the command in
// ios/Tests/README.md. Behind NUIB_UNIT_TESTS for the reason given in DevelopmentServerSourceTests.swift.
#if NUIB_UNIT_TESTS && DEBUG
import Foundation
import Network
import XCTest

@testable import NitroBrownfieldCore

final class DevelopmentProbeTests: XCTestCase {
  private var listeners: [NWListener] = []

  override func tearDown() {
    listeners.forEach { $0.cancel() }
    listeners = []
  }

  /// A local TCP listener: one that answers any request with a 404, or one that accepts and never answers.
  private func listener(answers: Bool) async throws -> UInt16 {
    let listener = try NWListener(using: .tcp, on: .any)
    listener.newConnectionHandler = { connection in
      connection.start(queue: .global())
      guard answers else { return }
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
        let response = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
      }
    }
    let ready = expectation(description: "listener ready")
    listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
    listener.start(queue: .global())
    await fulfillment(of: [ready], timeout: 5)
    listeners.append(listener)
    return try XCTUnwrap(listener.port?.rawValue)
  }

  private func timed(_ server: String, bound: TimeInterval = DevelopmentProbe.bound) async throws
    -> (DevelopmentProbe.Outcome, Double)
  {
    let url = try XCTUnwrap(URL(string: server))
    let started = Date()
    let outcome = await DevelopmentProbe.run(url, bound: bound)
    return (outcome, Date().timeIntervalSince(started) * 1000)
  }

  /// The loader starts the probe from the main thread during launch. The request must go out while the
  /// main thread is still busy; only its result needs the main thread. Synchronous, so it runs on the main thread and
  /// can block it.
  func testTheProbeStartsWhileTheMainThreadIsBusy() throws {
    XCTAssertTrue(Thread.isMainThread)
    let connected = DispatchSemaphore(value: 0)
    let listener = try NWListener(using: .tcp, on: .any)
    listener.newConnectionHandler = { connection in
      connected.signal()
      connection.start(queue: .global())
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
        let response = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
      }
    }
    let ready = expectation(description: "listener ready")
    listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
    listener.start(queue: .global())
    wait(for: [ready], timeout: 5)
    listeners.append(listener)
    let url = try XCTUnwrap(URL(string: "http://127.0.0.1:\(try XCTUnwrap(listener.port?.rawValue))"))

    let request = DevelopmentProbe.start(url)
    // Blocks the main thread, as a busy app launch does, until the listener sees the probe's connection.
    XCTAssertEqual(connected.wait(timeout: .now() + 1.5), .success, "the probe waited for the main thread")
    let answered = expectation(description: "probe answered")
    Task {
      let (outcome, _) = await request.value
      XCTAssertEqual(outcome, .answered)
      answered.fulfill()
    }
    wait(for: [answered], timeout: 5)
  }

  func testTheBoundIsTwoSeconds() {
    XCTAssertEqual(DevelopmentProbe.bound, 2)
  }

  func testAnyHTTPAnswerEvenA404CountsAsTheServerAnswering() async throws {
    let port = try await listener(answers: true)
    let (outcome, _) = try await timed("http://127.0.0.1:\(port)")
    XCTAssertEqual(outcome, .answered)
  }

  func testARefusedPortIsNoAnswerWithTheCauseAndLongBeforeTheBound() async throws {
    let (outcome, milliseconds) = try await timed("http://127.0.0.1:1")
    guard case .noAnswer(let cause) = outcome else { return XCTFail("a refused port is no answer, got \(outcome)") }
    // The cause is the system's own message, in the device's language, not the timeout's.
    XCTAssertFalse(cause.isEmpty)
    XCTAssertFalse(cause.hasPrefix("no answer within"), cause)
    XCTAssertLessThan(milliseconds, 1000)
  }

  func testAListenerThatNeverAnswersEndsAtTheBoundInTotal() async throws {
    let port = try await listener(answers: false)
    let (outcome, milliseconds) = try await timed("http://127.0.0.1:\(port)", bound: 0.5)
    XCTAssertEqual(outcome, .noAnswer("no answer within 500 ms"))
    XCTAssertGreaterThanOrEqual(milliseconds, 480)
    XCTAssertLessThan(milliseconds, 1500)
  }

  func testTheDefaultBoundAppliesInTotal() async throws {
    let port = try await listener(answers: false)
    let (outcome, milliseconds) = try await timed("http://127.0.0.1:\(port)")
    XCTAssertEqual(outcome, .noAnswer("no answer within 2000 ms"))
    XCTAssertGreaterThanOrEqual(milliseconds, 1980)
    XCTAssertLessThan(milliseconds, 3000)
  }
}
#endif
