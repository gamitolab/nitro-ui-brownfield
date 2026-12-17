// swift-tools-version: 6.4
// The fixed iOS runtime core of nitro-ui-brownfield-contract. Pure Swift: no Nitro, no base, no UIKit, so
// `swift test` runs on macOS. The package that joins it to the Nitro core module is `../Package.swift`.
import PackageDescription

let package = Package(
  name: "NitroBrownfieldContract",
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [
    .library(name: "NitroBrownfieldContract", targets: ["NitroBrownfieldContract"]),
  ],
  targets: [
    .target(
      name: "NitroBrownfieldContract",
      path: "Sources/NitroBrownfieldContract",
      swiftSettings: [.swiftLanguageMode(.v6)]
    ),
    .testTarget(
      name: "NitroBrownfieldContractTests",
      dependencies: ["NitroBrownfieldContract"],
      path: "Tests/NitroBrownfieldContractTests",
      swiftSettings: [.swiftLanguageMode(.v6)]
    ),
  ]
)
