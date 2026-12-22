import { globSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import metadata from '../../package.json' with { type: 'json' }
import { satisfiesVersionRange } from './versions.js'

const root = fileURLToPath(new URL('../../../..', import.meta.url))

test('every first-party plugin accepts the current host and the 1.x line', () => {
  const files = globSync('plugins/{*,examples/*}/wrongform.plugin.ts', { cwd: root })
  expect(files.length).toBeGreaterThan(40)
  for (const file of files) {
    const range = /\bengine: '([^']+)'/u.exec(readFileSync(root + '/' + file, 'utf8'))?.[1] ?? ''
    for (const host of [metadata.version, '1.0.0', '1.9.3']) expect(satisfiesVersionRange(host, range), `${file} on ${host}`).toBe(true)
    expect(satisfiesVersionRange('2.0.0', range), file).toBe(false)
  }
})
