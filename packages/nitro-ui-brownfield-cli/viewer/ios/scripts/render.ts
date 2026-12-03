#!/usr/bin/env bun
// Renders the iOS viewer project for a React project without building or installing it, for the viewer's own UI
// tests (and to open it in Xcode): bun scripts/render.ts <react project> <output directory>
// It packages the project's dev variant (simulator slice; cached layers after the first run), reads the presets and
// writes <output>/Viewer.xcodeproj with the generated ViewerArtifact package and Viewer/viewer.json.
import { resolve } from 'node:path'
import { buildViewerData } from '../../../src/viewer'
import { templateHash, viewerInputs } from '../../../src/viewer/cache'
import { iosViewer, renderProject } from '../../../src/viewer/ios'
import { formatProblem, readPresets } from '../../../src/viewer/presets'

const [projectArgument, outArgument] = process.argv.slice(2)
if (projectArgument === undefined || outArgument === undefined) {
  console.error('usage: bun scripts/render.ts <react project> <output directory>')
  process.exit(2)
}
const project = resolve(projectArgument)
const out = resolve(outArgument)
const viewer = iosViewer()
const { manifest, artifact } = await viewer.packageArtifact({ project, log: () => {} })
const { presets, problems } = await readPresets(project, manifest.contract)
for (const problem of problems) console.log(`invalid preset: ${formatProblem(problem)}`)
const inputs = viewerInputs('ios', manifest, await templateHash(viewer.template))
await renderProject(out, artifact, inputs, buildViewerData(manifest, presets, problems))
console.log(`${out}/Viewer.xcodeproj (${inputs.bundleId}, engine ${inputs.engine.slice(0, 12)})`)
