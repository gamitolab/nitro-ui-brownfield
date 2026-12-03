import type { BrownfieldConfig } from '../config'
import { type Manifest, readManifestFile } from '../manifest'

/*
 * The previous manifest of `nuib check`: what the next version is compared against (every publication keeps its
 * manifest, and the next version is compared with it). The manifest's read side (type, parser) lives in src/manifest.ts.
 */

/**
 * Where "the last published manifest" comes from. `--against <file>` is one source; the local registry of the
 * publish package (src/publish/registry.ts) is another, chosen from brownfield.registry or --registry.
 */
export interface PreviousManifestSource {
  describe: string
  /** The manifest and a human-readable location, or undefined when this source has none for the project. */
  find(project: string, config: BrownfieldConfig): Promise<{ manifest: Manifest; location: string } | undefined>
}

export function fileSource(path: string): PreviousManifestSource {
  return { describe: `file ${path}`, find: async () => ({ manifest: await readManifestFile(path), location: `file ${path}` }) }
}

/**
 * Sources tried when no --against is given and the brownfield key names no registry. The registry source
 * (src/publish/registry.ts, `registrySource`) is built per project from brownfield.registry by commands/check.ts.
 */
export const DEFAULT_PREVIOUS_SOURCES: PreviousManifestSource[] = []

export async function findPrevious(sources: PreviousManifestSource[], project: string, config: BrownfieldConfig) {
  for (const source of sources) {
    const found = await source.find(project, config)
    if (found !== undefined) return { manifest: found.manifest, source: found.location }
  }
  return undefined
}
