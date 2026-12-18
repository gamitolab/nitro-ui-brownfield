// swift-tools-version: 6.4

// Manifest of the binary build of nitro-ui-brownfield for iOS. `nuib package` (packages/nitro-ui-brownfield-cli)
// copies it as Package.swift into a staging package next to copies of an app's prepared native packages (`<app>/.nitro/native`), links `facade/`,
// `ios/` and `nitrogen/` from this library, and adds the app's compiled React framework under `content/`.
//
// It builds ONE dynamic library product, named after the facade, that holds:
// - the facade: pure Swift, no C++ interop, library evolution, its interface emitted from its own compile to an
//   absolute path (Xcode refuses $(...) macros in unsafeFlags). `nuib package` names it after the artifact
//   (`facade-name.txt`, default `NitroBrownfield`) and adds the Swift it generates from the TypeScript contract to
//   its sources; the core's `import NitroBrownfield` then resolves to it through `-module-alias`;
// - the core: the library's own targets, unchanged from Package.swift, plus the generated autolinking that
//   registers its Nitro module when the binary loads;
// - the layout provider, which a source build gets from the app's generated NitroUIApp package;
// - the project's own Nitro modules (`modules/modules.txt`, one `<package> <product>` per line) and the file that
//   registers their hybrid classes when the binary loads (`modules/ProjectModules.cpp`), both written by
//   `nuib package`. A source build gets them from the same NitroUIApp package;
// - for a project with contracts, the contract library (`contract/`, a link to the installed
//   nitro-ui-brownfield-contract written by `nuib package`): its app-facing Swift is linked into the facade
//   (`facade/contract/`), so the app imports one module, and its Nitro core is the four `NitroBrownfieldContractCore`
//   targets below, whose `import NitroBrownfieldContract` resolves to the facade through `-module-alias`. Its
//   generated autolinking registers it when the binary loads;
// - the app's compiled React framework (`content/NitroUIFramework.c`), from the same bundler run as `main.hbc`;
// - the Nitro, renderer, runtime and Hermes code, linked statically because their products are automatic;
// - in the dev variant only (`variant.txt`), NitroUIDev: the dev client's native side, developer menu and error sheet.
// The export list (`exports.txt`) keeps only the facade's symbols and `nuib_make_engine` visible.
//
// Keep the core targets in step with ../../Package.swift.

import Foundation
import PackageDescription

let name = "NitroBrownfieldCore"
let root = Context.packageDirectory
/// The name the library's sources import the facade by.
let sourceFacade = "NitroBrownfield"
/// The public module: the artifact's name, from `brownfield.name`, written by `nuib package`.
let facade =
  (try? String(contentsOfFile: root + "/facade-name.txt", encoding: .utf8))?
  .trimmingCharacters(in: .whitespacesAndNewlines) ?? sourceFacade
let facadeAlias: [SwiftSetting] =
  facade == sourceFacade ? [] : [.unsafeFlags(["-module-alias", "\(sourceFacade)=\(facade)"])]
let generated = "nitrogen/generated"
let facadeInterface = root + "/interface/\(facade).swiftinterface"
// Deployment target from the React project's `brownfield.ios.minimum`, written by `nuib package`.
let minimumIOS =
  (try? String(contentsOfFile: root + "/ios-minimum.txt", encoding: .utf8))?
  .trimmingCharacters(in: .whitespacesAndNewlines) ?? "16.0"
let platforms: [SupportedPlatform] = [.iOS(minimumIOS)]
// The artifact's variant, written by `nuib package --variant`: `dev` adds NitroUIDev to the core. nuib also builds
// that variant with the Swift condition DEBUG, under which the core's development loading (ios/Development.swift)
// and NitroUIDev compile. The release variant links no development code at all.
let variant =
  (try? String(contentsOfFile: root + "/variant.txt", encoding: .utf8))?
  .trimmingCharacters(in: .whitespacesAndNewlines) ?? "release"
let development = variant == "dev"
let developmentPackages: [Package.Dependency] = development ? [.package(path: "../nitro-ui-dev")] : []
let developmentProducts: [Target.Dependency] =
  development ? [.product(name: "NitroUIDev", package: "nitro-ui-dev")] : []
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
let swiftSources = ["ios", "\(generated)/apple/swift"]
let bridgeSources = [
  "c++", "NitroBrownfieldCore-Swift-Cxx-Bridge.cpp", "NitroBrownfieldCoreAutolinking.cpp", "NitroBrownfieldCoreAutolinking.mm",
]
let cxxSources = ["\(generated)/shared/c++"]

// The project's own Nitro modules. A staging package without the list (scripts/package-ios.sh) links none.
let projectModules: [(package: String, product: String)] =
  ((try? String(contentsOfFile: root + "/modules/modules.txt", encoding: .utf8)) ?? "")
  .split(separator: "\n")
  .compactMap { line in
    let parts = line.split(separator: " ")
    return parts.count == 2 ? (String(parts[0]), String(parts[1])) : nil
  }
let registersProjectModules = FileManager.default.fileExists(atPath: root + "/modules/ProjectModules.cpp")
let projectModuleTargets: [Target] =
  registersProjectModules
  ? [
    .target(
      name: "\(facade)Modules",
      dependencies: projectModules.map { .product(name: $0.product, package: $0.package) } + [
        .product(name: "NitroModules", package: "nitro-core")
      ],
      path: "modules",
      exclude: ["modules.txt"],
      sources: ["ProjectModules.cpp"],
      publicHeadersPath: ".",
      cxxSettings: cxxSettings
    )
  ] : []

// The contract library's Nitro core, laid out as in its own Package.swift (keep the two in step). The names are the
// library's: `apple.moduleName` of its nitro.json, and the module its sources import the facade by.
let contractName = "NitroBrownfieldContractCore"
let contractFacade = "NitroBrownfieldContract"
let contractRoot = "contract"
let hasContracts = FileManager.default.fileExists(atPath: root + "/\(contractRoot)/nitro.json")
let contractSwiftSources = ["ios/Core", "generated/swift/core", "\(generated)/apple/swift"].filter {
  FileManager.default.fileExists(atPath: root + "/\(contractRoot)/\($0)")
}
let contractBridgeSources = [
  "c++", "\(contractName)-Swift-Cxx-Bridge.cpp", "\(contractName)Autolinking.cpp", "\(contractName)Autolinking.mm",
]
let contractTargets: [Target] =
  !hasContracts
  ? []
  : [
    .target(
      name: "\(contractName)Cxx",
      dependencies: [.product(name: "NitroModules", package: "nitro-core")],
      path: "\(contractRoot)/\(generated)/shared/c++",
      publicHeadersPath: "include",
      cxxSettings: cxxSettings
    ),
    .target(
      name: "\(contractName)AppleCxx",
      dependencies: [.target(name: "\(contractName)Cxx"), .product(name: "NitroModules", package: "nitro-core")],
      path: "\(contractRoot)/\(generated)/apple/\(contractName)AppleCxx",
      cxxSettings: cxxSettings
    ),
    .target(
      name: contractName,
      dependencies: [
        .target(name: facade), .target(name: "\(contractName)AppleCxx"),
        .product(name: "NitroModules", package: "nitro-core"),
      ],
      path: contractRoot,
      exclude: excludes(in: contractRoot, keeping: contractSwiftSources),
      sources: contractSwiftSources,
      cxxSettings: cxxSettings,
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
        .unsafeFlags([
          "-Xfrontend", "-clang-header-expose-module",
          "-Xfrontend", "NitroModules=NitroModules-Swift.h",
        ]),
      ] + (facade == contractFacade ? [] : [.unsafeFlags(["-module-alias", "\(contractFacade)=\(facade)"])])
    ),
    .target(
      name: "\(contractName)SwiftBridge",
      dependencies: [
        .target(name: contractName), .target(name: "\(contractName)AppleCxx"),
        .product(name: "NitroModules", package: "nitro-core"),
      ],
      path: "\(contractRoot)/\(generated)/apple",
      exclude: excludes(in: "\(contractRoot)/\(generated)/apple", keeping: contractBridgeSources) + ["c++/include"],
      sources: contractBridgeSources,
      publicHeadersPath: "c++/include",
      cxxSettings: cxxSettings + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
  ]

let package = Package(
  name: facade,
  platforms: platforms,
  products: [
    .library(
      name: facade, type: .dynamic,
      targets: [facade, "\(name)Cxx", name, "\(name)SwiftBridge", "\(facade)Content"]
        + projectModuleTargets.map(\.name) + contractTargets.map(\.name))
  ],
  dependencies: [
    .package(path: "../nitro-core"),
    .package(path: "../nitro-ui-renderer"),
    .package(path: "../nitro-ui-runtime"),
    .package(path: "../layout-provider"),
  ] + developmentPackages + projectModules.map { .package(path: "../\($0.package)") },
  targets: [
    .target(
      name: facade,
      path: "facade",
      swiftSettings: [
        // The contract library's runtime, compiled into this target for a project with contracts, binds to the base
        // at its first entry; here the base is this module itself, so `canImport(NitroBrownfield)` cannot say so.
        .define("NITRO_BROWNFIELD_BINARY_FACADE"),
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .unsafeFlags(["-enable-library-evolution"]),
        .unsafeFlags(["-emit-module-interface-path", facadeInterface]),
      ]
    ),
    .target(
      name: "\(name)Cxx",
      dependencies: nitroDependencies,
      path: ".",
      exclude: excludes(in: ".", keeping: cxxSources),
      sources: cxxSources,
      publicHeadersPath: "\(generated)/shared/c++/include",
      cxxSettings: cxxSettings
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
        .product(name: "NitroLayoutProvider", package: "layout-provider")
      ] + developmentProducts,
      path: ".",
      // ios/Tests is the source package's test target (../../Package.swift), not part of the core.
      exclude: excludes(in: ".", keeping: swiftSources) + ["ios/Tests"],
      sources: swiftSources,
      cxxSettings: cxxSettings,
      swiftSettings: [
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
        .unsafeFlags([
          "-Xfrontend", "-clang-header-expose-module",
          "-Xfrontend", "NitroModules=NitroModules-Swift.h",
        ]),
      ] + facadeAlias
    ),
    .target(
      name: "\(name)SwiftBridge",
      dependencies: [.target(name: name), .target(name: "\(name)AppleCxx")] + nitroDependencies,
      path: "\(generated)/apple",
      exclude: excludes(in: "\(generated)/apple", keeping: bridgeSources) + ["c++/include"],
      sources: bridgeSources,
      publicHeadersPath: "c++/include",
      cxxSettings: cxxSettings + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
    // The app's React framework compiled to C by the bundler; its constructor registers it with the runtime.
    // Flags as the app's Xcode project compiles the same file.
    .target(
      name: "\(facade)Content",
      dependencies: [.product(name: "NitroUIRuntime", package: "nitro-ui-runtime")],
      path: "content",
      sources: ["NitroUIFramework.c"],
      publicHeadersPath: ".",
      cSettings: [
        .define("STATIC_HERMES"),
        .define("NDEBUG"),
        .unsafeFlags([
          "-w", "-fno-modules", "-fno-strict-aliasing", "-fno-strict-overflow",
          "-I", root + "/../nitro-hermes/Generated/include",
          "-I", root + "/../nitro-hermes/hermes/include",
          "-I", root + "/../nitro-ui-runtime/Sources/NitroUIRuntimeCxx/include",
        ]),
      ],
      linkerSettings: exportList()
    ),
  ] + projectModuleTargets + contractTargets,
  cxxLanguageStandard: .cxx20
)

/// `-exported_symbols_list exports.txt` when `nuib package` wrote one (it does unless --ios-no-export-list).
func exportList() -> [LinkerSetting] {
  let path = root + "/exports.txt"
  guard FileManager.default.fileExists(atPath: path) else { return [] }
  return [.unsafeFlags(["-Xlinker", "-exported_symbols_list", "-Xlinker", path])]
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
  let base = URL(fileURLWithPath: root).appendingPathComponent(path)
  return parents.sorted().flatMap { parent in
    let entries =
      (try? FileManager.default.contentsOfDirectory(
        atPath: base.appendingPathComponent(parent).path)) ?? []
    return entries.sorted().compactMap { entry in
      let entryPath = parent.isEmpty ? entry : "\(parent)/\(entry)"
      return entry.hasPrefix(".") || sources.contains(entryPath) || parents.contains(entryPath)
        ? nil : entryPath
    }
  }
}
