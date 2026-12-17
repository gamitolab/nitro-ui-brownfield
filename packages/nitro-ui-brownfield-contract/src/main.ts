/**
 * The package entry (`nitro-ui-brownfield-contract`): binds the runtime to the base, then exposes the public API of
 * `./index`. An app imports only this package; it never imports the base's internal API itself.
 */
import './runtime/base'

export * from './index'
