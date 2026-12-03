import { describe, expect, test } from 'bun:test'
import { symbolsPolicy } from '../../src/platform/leaks'
import { binary, homePath } from './zip'

describe('which unstripped libraries go beside the artifact', () => {
  const forbid = [homePath('Users')]

  test('a clean library is published', () => {
    expect(symbolsPolicy('libA.so', binary('./src/a.c'), forbid)).toEqual({ publish: true, findings: [] })
  })

  test("a prebuilt whose DWARF names only another machine's paths (fbjni's CI) is withheld", () => {
    const policy = symbolsPolicy('libfbjni.so', binary(['', 'home', 'runner', 'work', 'fbjni', 'OnLoad.cpp'].join('/')), forbid)
    expect(policy.publish).toBe(false)
    expect(policy.findings.map((finding) => finding.rule)).toEqual(['home-directory'])
  })

  test("a library naming this machine's paths is still published, so the release check fails on it instead of hiding it", () => {
    const policy = symbolsPolicy('libNitroUIRuntime.so', binary(`${homePath('Users', 'repo')}/a.c`), forbid)
    expect(policy.publish).toBe(true)
    expect(policy.findings.map((finding) => finding.rule)).toEqual(['home-directory', 'forbidden'])
  })
})
