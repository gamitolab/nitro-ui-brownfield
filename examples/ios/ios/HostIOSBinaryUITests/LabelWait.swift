import XCTest

extension XCUIElement {
  /// Waits up to `timeout` for the element's label to satisfy `predicate` (a format over `label`). Labels change after
  /// an element appears (the dev indicator says "connecting to …" before "connected to …", a block's state label says
  /// "mounting" before "live"), so a test asserts on a label only through this wait. Read `label` in the assertion's
  /// message: the message is built after the wait, so it shows the last label seen.
  func waitForLabel(_ predicate: NSPredicate, timeout: TimeInterval) -> Bool {
    XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: predicate, object: self)], timeout: timeout) == .completed
  }

  /// Waits for the label to equal `label`.
  func waitForLabel(equalTo label: String, timeout: TimeInterval) -> Bool {
    waitForLabel(NSPredicate(format: "label == %@", label), timeout: timeout)
  }

  /// Waits for the label to contain `text`.
  func waitForLabel(containing text: String, timeout: TimeInterval) -> Bool {
    waitForLabel(NSPredicate(format: "label CONTAINS %@", text), timeout: timeout)
  }
}
