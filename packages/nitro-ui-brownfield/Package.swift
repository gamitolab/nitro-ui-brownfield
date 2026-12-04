// swift-tools-version: 6.4

import Foundation
import PackageDescription

let name = "NitroBrownfieldCore"
// The public facade: pure Swift, no C++ interop, library evolution on. The core (`NitroBrownfieldCore` and its C++
// targets) imports it; it never imports the core. scripts/package-ios.sh builds both into one binary.
let facade = "NitroBrownfield"
let generated = "nitrogen/generated"
let nitroDependencies: [Target.Dependency] = [
  .product(name: "NitroModules", package: "nitro-core"),
  .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
  .product(name: "NitroUIRuntime", package: "nitro-ui-runtime"),
]
let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  .disableWarning("nullability-extension"),
]
// ios/ holds the core: the engine behind the facade and the implementation of the generated specs.
let swiftSources = ["ios", "\(generated)/apple/swift"]
// The generated autolinking (.mm, +load) registers the Nitro module when the library loads, so an app never calls a
// registration function itself.
let bridgeSources = [
  "c++", "NitroBrownfieldCore-Swift-Cxx-Bridge.cpp", "NitroBrownfieldCoreAutolinking.cpp", "NitroBrownfieldCoreAutolinking.mm",
]
// Handwritten C++ in cpp/ is shared with Android and compiles with the generated shared C++.
let userCxxSources = ["cpp"].filter(exists)
let cxxSources = ["\(generated)/shared/c++"] + userCxxSources
func userHeaderSearchPaths(relativeTo targetPath: String) -> [CXXSetting] {
  let packageDirectory = URL(fileURLWithPath: Context.packageDirectory)
  let targetComponents = packageDirectory.appendingPathComponent(targetPath).standardizedFileURL.pathComponents
  return userCxxSources.map { source in
    let sourceURL = packageDirectory.appendingPathComponent(source)
    var isDirectory: ObjCBool = false
    FileManager.default.fileExists(atPath: sourceURL.path, isDirectory: &isDirectory)
    let directory = isDirectory.boolValue ? sourceURL : sourceURL.deletingLastPathComponent()
    let headerComponents = directory.standardizedFileURL.pathComponents
    let commonCount = zip(targetComponents, headerComponents).prefix { $0.0 == $0.1 }.count
    let relativeComponents =
      Array(repeating: "..", count: targetComponents.count - commonCount)
      + headerComponents.dropFirst(commonCount)
    return .headerSearchPath(relativeComponents.isEmpty ? "." : relativeComponents.joined(separator: "/"))
  }
}

// Unit tests of the dependency-free development units (DevelopmentSource.swift, DevelopmentProbe.swift), on the iOS
// simulator; the command is in ios/Tests/README.md. A test bundle links the whole core, which needs the bridge target
// and a layout provider: a source build gets the provider from the app's generated package, so the tests exist only
// where `nitro-ui prepare` staged one beside this package. NUIB_UNIT_TESTS keeps the test files empty wherever else
// ios/ is compiled (nuib package compiles every file under it into the core).
let layoutProvider = "../layout-provider"
let unitTestDependencies: [Package.Dependency] = exists(layoutProvider) ? [.package(path: layoutProvider)] : []
let unitTestTargets: [Target] =
  exists(layoutProvider)
  ? [
    .testTarget(
      name: "\(name)Tests",
      dependencies: [
        .target(name: name), .target(name: facade), .target(name: "\(name)SwiftBridge"),
        .product(name: "NitroLayoutProvider", package: "layout-provider"),
      ],
      path: "ios/Tests",
      exclude: ["README.md"],
      cxxSettings: cxxSettings,
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .interoperabilityMode(.Cxx),
        .define("NUIB_UNIT_TESTS"),
      ]
    )
  ] : []

// Bare-host integration. Nitrogen generates the bindings; this manifest owns the targets.
let package = Package(
  name: name,
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [
    // Source consumers (the generated NitroUIApp package) link this product and import only the facade.
    .library(name: name, targets: [facade, "\(name)Cxx", name, "\(name)SwiftBridge"])
  ],
  dependencies: [
    .package(path: "../nitro-core"),
    .package(path: "../nitro-ui-renderer"),
    .package(path: "../nitro-ui-runtime"),
    // Development loading (ios/Development.swift, Debug only). SwiftPM cannot pick a dependency by configuration
    // (a SwiftPM limitation), so a source build always links NitroUIDev; its code is compiled out of Release.
    .package(path: "../nitro-ui-dev"),
  ] + unitTestDependencies,
  targets: [
    .target(
      name: facade,
      path: "facade",
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .unsafeFlags(["-enable-library-evolution"]),
      ]
    ),
    .target(
      name: "\(name)Cxx",
      dependencies: nitroDependencies,
      path: ".",
      exclude: excludes(in: ".", keeping: cxxSources),
      sources: cxxSources,
      publicHeadersPath: "\(generated)/shared/c++/include",
      cxxSettings: cxxSettings + userHeaderSearchPaths(relativeTo: ".")
    ),
    .target(
      name: "\(name)AppleCxx",
      dependencies: [.target(name: "\(name)Cxx")] + nitroDependencies,
      path: "\(generated)/apple/\(name)AppleCxx",
      cxxSettings: cxxSettings
    ),
    .target(
      name: name,
      dependencies: [.target(name: facade), .target(name: "\(name)AppleCxx")] + nitroDependencies + [
        .product(name: "NitroUIDev", package: "nitro-ui-dev")
      ],
      path: ".",
      // ios/Tests is the test target below, not part of the core.
      exclude: excludes(in: ".", keeping: swiftSources) + ["ios/Tests"],
      sources: swiftSources,
      cxxSettings: cxxSettings,
      swiftSettings: [
        // UIKit implementations run synchronously on the host's main thread.
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
        .unsafeFlags([
          "-Xfrontend", "-clang-header-expose-module",
          "-Xfrontend", "NitroModules=NitroModules-Swift.h",
        ]),
      ]
    ),
    .target(
      name: "\(name)SwiftBridge",
      dependencies: [.target(name: name), .target(name: "\(name)AppleCxx")] + nitroDependencies,
      path: "\(generated)/apple",
      exclude: excludes(in: "\(generated)/apple", keeping: bridgeSources) + ["c++/include"],
      sources: bridgeSources,
      publicHeadersPath: "c++/include",
      cxxSettings: cxxSettings + userHeaderSearchPaths(relativeTo: "\(generated)/apple") + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
  ] + unitTestTargets,
  cxxLanguageStandard: .cxx20
)

func exists(_ path: String) -> Bool {
  FileManager.default.fileExists(
    atPath: URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path).path
  )
}

func excludes(in path: String, keeping sources: [String]) -> [String] {
  var parents: Set<String> = [""]
  for source in sources {
    var components = source.split(separator: "/").dropLast()
    while !components.isEmpty {
      parents.insert(components.joined(separator: "/"))
      components = components.dropLast()
    }
  }
  let root = URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path)
  return parents.sorted().flatMap { parent in
    let entries =
      (try? FileManager.default.contentsOfDirectory(
        atPath: root.appendingPathComponent(parent).path)) ?? []
    return entries.sorted().compactMap { entry in
      let entryPath = parent.isEmpty ? entry : "\(parent)/\(entry)"
      return entry.hasPrefix(".") || sources.contains(entryPath) || parents.contains(entryPath)
        ? nil : entryPath
    }
  }
}
