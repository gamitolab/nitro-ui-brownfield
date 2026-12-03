#!/usr/bin/env bun
// Renders the Android viewer project for a React project without building or installing it, for the viewer's own
// instrumented tests (and to open it in Android Studio): bun scripts/render.ts <react project> <output directory>
// It packages the project's dev variant (arm64-v8a; cached layers after the first run), reads the presets and writes
// <output> with viewer.properties, the generated Artifact.kt and app/src/main/assets/viewer.json.
import { resolve } from 'node:path'
import { buildViewerData } from '../../../src/viewer'
import { androidViewer, renderProject } from '../../../src/viewer/android'
import { templateHash, viewerInputs } from '../../../src/viewer/cache'
import { formatProblem, readPresets } from '../../../src/viewer/presets'

const [projectArgument, outArgument] = process.argv.slice(2)
if (projectArgument === undefined || outArgument === undefined) {
  console.error('usage: bun scripts/render.ts <react project> <output directory>')
  process.exit(2)
}
const project = resolve(projectArgument)
const out = resolve(outArgument)
const viewer = androidViewer()
const { manifest, artifact } = await viewer.packageArtifact({ project, log: () => {} })
const { presets, problems } = await readPresets(project, manifest.contract)
for (const problem of problems) console.log(`invalid preset: ${formatProblem(problem)}`)
const inputs = viewerInputs('android', manifest, await templateHash(viewer.template))
await renderProject(out, artifact, manifest, inputs, buildViewerData(manifest, presets, problems))
console.log(`${out} (${inputs.bundleId}, engine ${inputs.engine.slice(0, 12)})`)
