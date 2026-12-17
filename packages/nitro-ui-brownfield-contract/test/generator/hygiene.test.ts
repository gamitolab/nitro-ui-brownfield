import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = join(import.meta.dir, '..', '..')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '__snapshots__') return []
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const sources = [...files(join(root, 'src')), ...files(join(root, 'test')), join(root, 'package.json'), join(root, 'README.md'), join(root, 'tsconfig.json')]

// Built from parts so that this file does not match itself.
const oldNames = [['react', 'nitro'].join('-'), ['React', 'Nitro'].join(''), ['r', 'nb'].join('')]
const packagingCli = ['brownfield', 'cli'].join('-')

test('no source, test or doc of the package uses an old name', () => {
  const hits = sources.flatMap((path) => {
    const text = readFileSync(path, 'utf8')
    return oldNames.filter((name) => text.includes(name)).map((name) => `${relative(root, path)}: ${name}`)
  })
  expect(hits).toEqual([])
})

test('nothing imports from the packaging CLI or depends on it', () => {
  const hits = sources.filter((path) => readFileSync(path, 'utf8').includes(packagingCli))
  expect(hits.map((path) => relative(root, path))).toEqual([])
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  expect(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })).toEqual(['@ts-morph/common', 'nitro-core', 'nitro-ui-brownfield', '@types/node', '@types/react', '@types/react-reconciler', 'nitro-ui-cli', 'nitrogen', 'react', 'react-reconciler', 'typescript', '@types/bun'])
  // React is the app's (a peer); the reconciler only renders the runtime tests.
  expect(manifest.peerDependencies).toEqual({ react: '19.3.0' })
})

test('the base is imported by one file only, the production binding, which the package entry loads first', () => {
  const importers = files(join(root, 'src')).filter((path) => /from 'nitro-ui-brownfield(\/[a-z]+)?'/.test(readFileSync(path, 'utf8')))
  expect(importers.map((path) => relative(root, path))).toEqual(['src/runtime/base.ts'])
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // The entry is the built `main`, whose first import is the binding.
  expect(manifest.exports['.']).toEqual({ types: './dist/main.d.ts', default: './dist/main.js' })
  expect(readFileSync(join(root, 'src', 'main.ts'), 'utf8')).toMatch(/^import '\.\/runtime\/base'$/m)
})

test('the root entry is the vocabulary types and the React runtime, never the compiler', async () => {
  const entry = await import('../../src/index')
  expect(Object.keys(entry).sort()).toEqual(['ContractError', 'consume', 'provide', 'providedValue', 'useContract', 'useProvide', 'useValue'])
  const text = readFileSync(join(root, 'src', 'index.ts'), 'utf8')
  expect(text).not.toMatch(/from '\.\/generator/)
  expect(text).toContain("export type { Contract, Int64, UInt64, Value } from './contract'")
})

test('the vocabulary file holds types only, so a contract file pulls in no runtime code', async () => {
  expect(Object.keys(await import('../../src/contract'))).toEqual([])
})

test('the generator front half is the ./generator entry', async () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  expect(manifest.exports['./generator']).toEqual({ types: './dist/generator/index.d.ts', default: './dist/generator/index.js' })
  const entry = await import('../../src/generator/index')
  expect(Object.keys(entry)).toEqual(
    expect.arrayContaining(['CANONICAL_FORM', 'DIAGNOSTICS', 'canonicalForm', 'formatDiagnostic', 'hashContract', 'readContracts', 'VOCABULARY_MODULE', 'KEYWORDS']),
  )
})
