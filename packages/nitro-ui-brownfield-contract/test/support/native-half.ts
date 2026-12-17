/**
 * Tests of the package's native half (`Package.swift`, `ios/`, `android/`). While it is not in the tree they are
 * skipped, with or without `CI`, and the reason is part of the name the runner prints.
 */
import { test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const PKG = join(import.meta.dir, '..', '..')

export const NATIVE_HALF = ['Package.swift', 'ios', 'android'].every((name) => existsSync(join(PKG, name)))
export const NATIVE_HALF_REASON = 'the native half arrives in a later pull request'

export function nativeHalfTest(name: string, body: () => void | Promise<void>): void {
  if (NATIVE_HALF) test(name, body)
  else test.skip(`${name} (skipped: ${NATIVE_HALF_REASON})`, body)
}
