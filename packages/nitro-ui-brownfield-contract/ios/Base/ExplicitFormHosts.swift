// The explicit form on the base's hosts: a full-screen `SurfaceViewController` (and its subclasses) and an
// embedded `SurfaceHostView` are receivers of `consume`. The base is not edited and knows nothing about contracts;
// the conformance lives here, in the facade the app imports.
import NitroBrownfield

extension SurfaceViewController: ContractSurface {
  /// The id of the surface this controller hosts: the one its React providers register under.
  public var contractSurfaceId: String { descriptor.id }
}

extension SurfaceHostView: ContractSurface {
  /// The id of the surface this view hosts: the one its React providers register under.
  public var contractSurfaceId: String { descriptor.id }
}
