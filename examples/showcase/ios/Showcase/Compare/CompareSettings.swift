/// The one settings object of the comparison (the stress controls). Both lists always get the same values: items
/// and cell reach `TrailList` through `updateProps` and the native list reloads with them. Scroll speed and run length
/// are kept for the solo runs.
struct CompareSettings: Equatable {
  enum Cell: String, CaseIterable { case text, image }
  enum Speed: String, CaseIterable { case slow, fast }

  static let itemOptions = [0, 100, 1_000, 10_000]
  static let runLengthOptions: [Double] = [5, 10, 20]

  var items = 1_000
  var cell = Cell.image
  var speed = Speed.fast
  var runLengthS: Double = 10

  /// The settings the Compare screen applied last; the solo runs read them.
  @MainActor static var current = CompareSettings()

  /// "1,000", written by hand so the locale never changes the separator.
  static func itemsText(_ count: Int) -> String {
    let digits = String(count)
    var out = ""
    for (index, character) in digits.enumerated() {
      if index > 0, (digits.count - index) % 3 == 0 { out.append(",") }
      out.append(character)
    }
    return out
  }
}
