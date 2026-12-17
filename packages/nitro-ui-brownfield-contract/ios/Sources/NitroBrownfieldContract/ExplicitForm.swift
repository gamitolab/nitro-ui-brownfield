// The explicit form (resolution rule 1, `ContractRuntime.resolve`). With `ios/Base/ExplicitFormHosts.swift`, the only
// files whose public declarations may say "surface". The base's `SurfaceViewController` and `SurfaceHostView` conform
// there.

/// Something that is one surface with an id: consuming through it addresses only that surface's provider.
@MainActor
public protocol ContractSurface: AnyObject {
  /// The id the surface's React providers register with.
  var contractSurfaceId: String { get }
}

extension ContractSurface {
  /// A consumer that reaches only this surface's enabled provider of `contract`, active or not.
  public func consume<C: Contract>(_ contract: C.Type) -> C.Consumer {
    C.consumer(.named(contractSurfaceId))
  }
}
