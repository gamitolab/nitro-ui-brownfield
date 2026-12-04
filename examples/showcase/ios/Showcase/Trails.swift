import Foundation

/// One row of the Trails data set, read from shared/trails.json, the copy the React surfaces read too.
struct Trail: Decodable, Equatable {
  let id: Int
  let name: String
  let region: String
  let distanceKm: Double
  let ascentM: Int
  let difficulty: String
  /// Resource name of the photo in the main bundle; React loads the same name.
  let image: String
}

enum Trails {
  static let all: [Trail] = {
    guard let url = Bundle.main.url(forResource: "trails", withExtension: "json") else {
      preconditionFailure("trails.json is missing from the app bundle")
    }
    do {
      struct File: Decodable { let trails: [Trail] }
      return try JSONDecoder().decode(File.self, from: Data(contentsOf: url)).trails
    } catch {
      preconditionFailure("trails.json does not decode: \(error)")
    }
  }()
}
