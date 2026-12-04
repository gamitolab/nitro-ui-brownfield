// swift-tools-version: 6.0
// The measurement maths of the showcase, with no UIKit and no library import, so its tests run on the Mac with
// `swift test` (no simulator). The app adds this package and feeds it from CADisplayLink, task_info and the
// library's callbacks (Showcase/Instruments).
import PackageDescription

let package = Package(
  name: "ShowcaseInstruments",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [.library(name: "ShowcaseInstruments", targets: ["ShowcaseInstruments"])],
  targets: [
    .target(name: "ShowcaseInstruments"),
    .testTarget(name: "ShowcaseInstrumentsTests", dependencies: ["ShowcaseInstruments"]),
  ]
)
