import { type Contract, CONTRACT_SCHEMA } from '../contract'
import { ContractError, readContract } from '../contract-reader'
import { packageDirectory } from '../project'
import { type ContractDiscovery, discoverContracts, type ProjectContracts, readProjectContracts } from './generator'
import { barrierPatterns, crossCheckNames } from './names'

/**
 * The whole contract of a project, as `nuib package`, `nuib check` and `nuib publish` all read it, so the three agree
 * on `hashes.contract`: the surfaces (contract-reader.ts) and, for a project with contracts, one `channels` entry per
 * contract. Nothing is written here.
 *
 * Order: the contracts are read first (a generator diagnostic stops here) and their names are checked against the entry
 * type, the base API and the iOS facade barrier; then `afterContracts` runs (`nuib package` writes the generated code
 * there, so the surfaces are read with the generated TypeScript half in place); then the surfaces are read and the
 * names of both are cross-checked. Every check runs before nitro-ui prepare and any build.
 */
export interface ProjectContract {
  contract: Contract
  discovery: ContractDiscovery
  /** Undefined for a project without contracts. */
  contracts?: ProjectContracts
}

export async function readProjectContract(project: string, artifact: string, afterContracts?: (contracts: ProjectContracts) => Promise<void>): Promise<ProjectContract> {
  const discovery = discoverContracts(project)
  if (discovery.state !== 'contracts') return { contract: await readContract(project, artifact), discovery }
  const contracts = await readProjectContracts(project, discovery.library, discovery.files)
  const barrier = barrierPatterns(baseLibrary(project, contracts))
  // What needs no surface is checked before anything is written.
  const early = crossCheckNames({ types: contracts.types, surfaces: { schema: CONTRACT_SCHEMA, surfaces: [], channels: [] }, artifact, barrier })
  if (early.length > 0) throw new ContractError(early)
  await afterContracts?.(contracts)
  const surfaces = await readContract(project, artifact)
  const problems = crossCheckNames({ types: contracts.types, surfaces, artifact, barrier })
  if (problems.length > 0) throw new ContractError(problems)
  return { contract: { ...surfaces, channels: contracts.channels }, discovery, contracts }
}

/** The base library the project packages with; the contract library depends on it, so it is looked up from there too. */
function baseLibrary(project: string, contracts: ProjectContracts): string {
  try {
    return packageDirectory('nitro-ui-brownfield', project)
  } catch (error) {
    try {
      return packageDirectory('nitro-ui-brownfield', contracts.library.real)
    } catch {
      throw error
    }
  }
}
