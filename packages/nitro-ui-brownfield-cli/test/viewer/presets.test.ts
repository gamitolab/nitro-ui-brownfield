import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { formatProblem, readPresets } from '../../src/viewer/presets'
import { contract } from './fixture'

async function project(files: Record<string, unknown>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nuib-presets-'))
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), typeof value === 'string' ? value : JSON.stringify(value, null, 2))
  }
  return root
}

describe('presets: <Surface>.presets.json next to the surface source', () => {
  test('named cases are read per surface, in file order, with the file they came from', async () => {
    const root = await project({
      'src/surfaces/Profile.presets.json': { presets: [{ name: 'Ada', props: { userName: 'Ada' } }, { name: 'Empty name', props: { userName: '' } }] },
    })
    const { presets, problems } = await readPresets(root, contract)
    expect(problems).toEqual([])
    expect(presets).toEqual({
      Profile: [
        { name: 'Ada', props: { userName: 'Ada' }, file: 'src/surfaces/Profile.presets.json' },
        { name: 'Empty name', props: { userName: '' }, file: 'src/surfaces/Profile.presets.json' },
      ],
    })
  })

  test('an invalid preset is reported with file, JSON path and reason, and left out; the valid ones stay', async () => {
    const root = await project({
      'src/PointsHistory.presets.json': {
        presets: [
          { name: 'Last month', props: { userId: '42', limit: 5, compact: false, tags: [], filter: 'lastMonth' } },
          { name: 'Bad filter', props: { userId: '42', limit: 5, compact: false, tags: [], filter: 'lastYear' } },
          { name: 'No user', props: { limit: 5, compact: false, tags: [] } },
        ],
      },
    })
    const { presets, problems } = await readPresets(root, contract)
    expect(presets.PointsHistory!.map((preset) => preset.name)).toEqual(['Last month'])
    expect(problems).toEqual([
      { file: 'src/PointsHistory.presets.json', path: 'presets[1].props.filter', reason: 'expected one of "lastMonth", "all", got "lastYear"' },
      { file: 'src/PointsHistory.presets.json', path: 'presets[2].props.userId', reason: 'missing required property (string)' },
    ])
    expect(formatProblem(problems[0]!)).toBe(
      'src/PointsHistory.presets.json: presets[1].props.filter: expected one of "lastMonth", "all", got "lastYear"',
    )
  })

  test('file-level problems: not JSON, wrong shape, unknown surface, duplicate and unnamed presets', async () => {
    const root = await project({
      'src/a/Profile.presets.json': '{ "presets": [',
      'src/b/Wizard.presets.json': { presets: [] },
      'src/c/PointsHistory.presets.json': { cases: [] },
      'src/d/Profile.presets.json': { presets: [{ name: 'Ada', props: { userName: 'Ada' } }, { name: 'Ada', props: { userName: 'Bo' } }, { props: {} }] },
    })
    const { problems, presets } = await readPresets(root, contract)
    expect(problems.map(formatProblem)).toEqual([
      expect.stringMatching(/^src\/a\/Profile\.presets\.json: not JSON: /),
      'src/b/Wizard.presets.json: no surface named "Wizard" in the contract (surfaces: PointsHistory, Profile)',
      'src/c/PointsHistory.presets.json: expected an object with a "presets" array',
      'src/d/Profile.presets.json: presets[1].name: a second preset named "Ada"',
      'src/d/Profile.presets.json: presets[2].name: expected a non-empty string',
    ])
    expect(presets.Profile!.map((preset) => preset.name)).toEqual(['Ada'])
  })

  test('dependencies, build output and native folders are not searched', async () => {
    const root = await project({
      'node_modules/x/Profile.presets.json': { presets: 'nope' },
      '.nuib/out/Profile.presets.json': { presets: 'nope' },
      'ios/Profile.presets.json': { presets: 'nope' },
      'android/Profile.presets.json': { presets: 'nope' },
    })
    expect(await readPresets(root, contract)).toEqual({ presets: {}, problems: [] })
  })
})
