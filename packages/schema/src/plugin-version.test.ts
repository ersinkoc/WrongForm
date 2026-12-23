import { expect, test } from 'vitest'
import { runsPublishedPlugin } from './plugin-version.js'

test.each([
  ['0.33.0', 'core', '0.33.0', true],
  ['0.34.0', 'core', '0.33.0', true],
  ['1.10.0', 'core', '1.9.5', true],
  ['1.2.4', 'core', '1.2.3', true],
  ['0.33.0', 'core', '0.34.0', false],
  ['1.2.3', 'core', '1.2.4', false],
  ['1.0.0', 'core', '0.34.0', false],
  ['2.0.0', 'core', '1.9.0', false],
  ['0.34.0-rc.1', 'core', '0.33.0', false],
  ['0.34.0', 'core', '0.33.0-rc.1', false],
  ['1.2.0-rc.1', 'core', '1.2.0-rc.1', true],
  ['0.34.0', 'platform', '0.33.0', false],
  ['0.33.0', 'platform', '0.33.0', true],
  ['0.34.0', undefined, '0.33.0', false],
] as const)('installed %s (%s) against published %s: %s', (version, trust, published, allowed) => {
  expect(runsPublishedPlugin({ version, trust }, published)).toBe(allowed)
})
