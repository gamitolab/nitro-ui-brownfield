import { describe, expect, test } from 'bun:test'
import { generatorFailure } from '../../src/contracts/generator'
import { javaScriptRuntime } from '../../src/spawn'

describe('running the library generator', () => {
  test('the runtime is the one this CLI runs on, never a program looked up on PATH', () => {
    expect(javaScriptRuntime()).toBe(process.execPath)
  })

  test('a refusal is what the command printed: standard error when it has text, else standard output, else the exit status', () => {
    expect(generatorFailure(1, 'written: a\n', 'src/a.ts was edited by hand\n')).toBe('src/a.ts was edited by hand')
    expect(generatorFailure(1, 'usage: nitro-ui-contract generate …\n\n', '')).toBe('usage: nitro-ui-contract generate …')
    expect(generatorFailure(3, '', '')).toBe('nitro-ui-contract generate exited with 3')
  })
})
