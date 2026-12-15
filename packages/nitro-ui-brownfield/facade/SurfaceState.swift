public import Foundation

// MARK: Failures

/// Why a surface or the runtime failed. The engine translates the causes JavaScript reports into this
/// type. One case per cause the spec defines, plus `duplicateSurfaceId`, which only the native side detects.
/// `stringValue` is the serialized form (`bundle-missing`, ...).
public enum SurfaceFailureReason: Sendable, Hashable, CustomStringConvertible {
  case bundleMissing
  case fingerprintMismatch
  case evaluationError
  case surfaceNotRegistered
  case renderException
  /// The host opened a descriptor id another host holds (any state other than `described` or `closed`). Only the
  /// second host fails. Detected natively, never reported by JavaScript.
  case duplicateSurfaceId(id: String)

  /// Boot causes re-create the runtime on retry.
  public var isBootCause: Bool {
    switch self {
    case .bundleMissing, .fingerprintMismatch, .evaluationError: return true
    case .surfaceNotRegistered, .renderException, .duplicateSurfaceId: return false
    }
  }

  /// The serialized form, as before this type existed. The id of `duplicateSurfaceId` is not part of it.
  public var stringValue: String {
    switch self {
    case .bundleMissing: return "bundle-missing"
    case .fingerprintMismatch: return "fingerprint-mismatch"
    case .evaluationError: return "evaluation-error"
    case .surfaceNotRegistered: return "surface-not-registered"
    case .renderException: return "render-exception"
    case .duplicateSurfaceId: return "duplicate-surface-id"
    }
  }

  public var description: String { stringValue }
}

public struct SurfaceFailure: Error, Sendable, Equatable, CustomStringConvertible {
  public let cause: SurfaceFailureReason
  /// Human readable, from the underlying error.
  public let message: String
  /// Set for boot causes; nil for surface causes.
  public let stage: BootStage?

  public init(cause: SurfaceFailureReason, message: String, stage: BootStage?) {
    self.cause = cause
    self.message = message
    self.stage = stage
  }

  public var description: String {
    "\(cause.stringValue)\(stage.map { " at \($0.rawValue)" } ?? ""): \(message)"
  }
}

// MARK: Surface states

@frozen public enum SurfaceState: Sendable, Equatable {
  case described
  case mounting
  case live
  case failed(SurfaceFailure)
  case closed
  /// Reserved, never entered in this version.
  case suspended
}

// MARK: Boot

@frozen public enum BootPolicy: Sendable {
  case lazy
  /// API only: behaves as `lazy` in this version.
  case idle
  case eager
}

@frozen public enum BootStage: String, Sendable {
  case createHermes, prepareBytecode, evaluate, mount
}

@frozen public enum StageOutcome: Sendable, Equatable, CustomStringConvertible {
  case ran(durationMs: Double)
  case alreadyDone
  case mergedInto(BootStage)
  case failed(durationMs: Double)
  case notReached

  public var description: String {
    switch self {
    case .ran(let ms): return String(format: "ran %.3f ms", ms)
    case .alreadyDone: return "alreadyDone"
    case .mergedInto(let stage): return "mergedInto(\(stage.rawValue))"
    case .failed(let ms): return String(format: "failed %.3f ms", ms)
    case .notReached: return "notReached"
    }
  }
}

public struct StageTiming: Sendable, Equatable {
  public let stage: BootStage
  public let outcome: StageOutcome
}

public struct BootReport: Sendable {
  public let requestedPolicy: BootPolicy
  public let appliedPolicy: BootPolicy
  public let stages: [StageTiming]
  /// Where the JavaScript of this boot came from.
  public let loadedContent: LoadedContent
}

/// Where the JavaScript a boot ran came from. A release build of the library only ever reports `embedded`: it
/// never contacts a server.
@frozen public enum LoadedContent: Sendable, Equatable {
  /// The bundle the app configured: the content packaged in the artifact, or the `BundleSource` it passed.
  case embedded
  /// The scripts of the development server at this URL.
  case developmentServer(URL)
  /// The bundle the app configured, because the development server at this URL did not answer.
  case embeddedAfterServerFailure(URL)
}

public struct SurfaceTimings: Sendable {
  public let surfaceId: String
  public let boot: [StageTiming]
  public let mount: StageTiming
}

/// Where the app's JavaScript comes from.
@frozen public enum BundleSource: Sendable {
  /// A file inside a bundle, resolved against `bundle.bundleURL`. Release builds ship `main.hbc`, Debug builds `main.js`.
  case embedded(path: String = "main.hbc", bundle: Bundle = .main)
  /// An absolute file URL. Stages 2 and 3 cannot be separated for it.
  case file(URL)
  /// Script files evaluated in order, each with its own source URL, such as the client and app scripts a
  /// development server serves. Stages 2 and 3 run as one call per file.
  case scripts([ScriptFile])
}

/// A local JavaScript file and the URL stack traces and hot reloading know it by.
public struct ScriptFile: Sendable, Equatable {
  public let file: URL
  public let sourceURL: URL

  public init(file: URL, sourceURL: URL) {
    self.file = file
    self.sourceURL = sourceURL
  }
}

@frozen public enum RuntimeState: Sendable, Equatable {
  case notStarted
  case booting(BootStage)
  case ready
  case failed(SurfaceFailure)
}

// MARK: Surface activity

/// Whether a surface is the one a person sees and uses right now, and when it last became so.
public struct SurfaceActivity: Sendable, Equatable {
  /// Between `viewDidAppear` and `viewWillDisappear` of the surface's view controller; for an embedded
  /// `SurfaceHostView`, of its nearest view controller. A surface under a sheet or an `overFullScreen`
  /// presentation stays active; scrolling does not count.
  public let isActive: Bool
  /// Order in which surfaces became active; higher is later; 0 = never active. Kept while inactive. A surface that
  /// was covered by a full-screen presentation gets its old order back when the presentation is dismissed (the
  /// counterpart of an Activity-wide pause on Android); after a push, a tab change or a removal from the window it gets a new one.
  public let activatedAt: UInt64
}
