import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { expect, test } from 'vitest'
import { prepareSourceManifest } from './manifest.js'

const config = v.strictObject({ port: v.number().default(42) })
const source = {
  id: 'sample-plugin', version: '1.0.0', engine: '>=0.9.0 <2.0.0', trust: 'platform', author: 'Fixture', license: 'MIT',
  displayName: { en: 'Fixture' }, description: { en: 'Sample source' },
  config, configScope: 'tenant', entries: { server: './src/server.ts', runtime: './src/runtime.tsx' },
}
const hash = `sha256-${createHash('sha256').update('test').digest('base64')}`

test('validates source entry paths, exports vld JSON Schema and normalizes distribution paths', () => {
  const prepared = prepareSourceManifest(source, { server: hash, runtime: hash })
  expect(prepared.sourceEntries).toEqual(source.entries)
  expect(prepared.configSchema).toBe(config)
  expect(prepared.manifest).toMatchObject({
    configScope: 'tenant', entries: { server: './server.js', runtime: './runtime.js' },
    integrity: { server: hash, runtime: hash }, config: config.toJSONSchema(), permissions: [], contributes: [],
  })
})

test('rejects invalid source, incompatible config shape and missing integrity', () => {
  const bad = expect.objectContaining({ code: 'plugin.invalid_manifest' })
  expect(() => prepareSourceManifest(source, { server: hash })).toThrow(bad)
  expect(() => prepareSourceManifest({ ...source, entries: { server: './../server.ts' } }, { server: hash })).toThrow(bad)
  expect(() => prepareSourceManifest({ ...source, config: {} }, { server: hash, runtime: hash })).toThrow(bad)
  expect(() => prepareSourceManifest({ ...source, entries: { runtime: './src/runtime.tsx' } }, { runtime: hash })).toThrow(bad)
})
