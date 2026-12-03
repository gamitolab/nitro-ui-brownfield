import { describe, expect, test } from 'bun:test'
import { setAppScope } from '../appScope'

describe('setAppScope', () => {
  test('is specified but not built in this version', () => {
    expect(() => setAppScope(({ children }) => children as never)).toThrow('setAppScope is not built in this version')
  })
})
