import { expect, test } from 'vitest'
import { parsePluginManifest } from './manifest.js'

const sha256 = `sha256-${'a'.repeat(42)}A=`
const minimal = {
  id: 'example-plugin',
  version: '1.2.0',
  engine: '^0.9.0',
  trust: 'platform',
  author: 'WrongForm',
  license: 'MIT',
  displayName: { en: 'Example', tr: 'Örnek' },
  description: { en: 'An example plugin' },
  entries: { server: './server.js' },
  integrity: { server: sha256 },
}

test('preserves published manifest metadata and defaults the declarations', () => {
  expect(parsePluginManifest(minimal)).toEqual({
    ...minimal, dependsOn: {}, contributes: [], permissions: [], secrets: [],
  })
  const manifest = {
    ...minimal,
    version: '1.2.0-rc.2+build.1',
    homepage: 'https://example.com',
    dependsOn: { 'core-fields': '^1.0.0' },
    functionsNamespace: 'example',
    contributes: ['fields', 'functions', 'httpRoutes', 'kmsProviders'],
    permissions: [
      'storage:own', 'network:*.example.com', 'network:api.example.com', 'http:routes',
      'hooks:submission.beforeSave', 'events:subscribe:submission.*', 'secrets',
    ],
    config: { type: 'object', properties: { enabled: { type: 'boolean' } } },
    configScope: 'both',
    secrets: [{ name: 'apiKey', scope: 'tenant', label: { en: 'API key' } }],
    entries: { server: './server.js', runtime: './runtime.js', builder: './builder.js', print: './print.js' },
    integrity: { server: sha256, runtime: sha256, builder: sha256, print: sha256 },
  }
  expect(parsePluginManifest(manifest)).toEqual(manifest)
})

test.each([
  { id: 'bad/id' }, { version: '1.2.0-001' }, { version: '01.2.0' }, { engine: ' ' },
  { trust: 'tenant' }, { dependsOn: { 'INVALID?': '^1.2.0' } },
  { contributes: ['missingRegistry'] }, { contributes: ['fields', 'fields'] },
  { permissions: ['network:*.example.com', 'network:*.example.com'] },
  { permissions: ['network:api.example.com:443'] }, { permissions: ['network:https://example.com'] },
  { permissions: ['network:example.*'] }, { permissions: ['network:EXAMPLE.com'] },
  { permissions: ['hooks:submission.*'] }, { permissions: ['events:subscribe:submission.cr*'] },
  { permissions: ['network:'] }, { permissions: ['forms:write'] }, { permissions: ['unknown'] },
  { entries: { server: '../server.js' } }, { entries: { server: './src/server.ts' } },
  { integrity: {} }, { integrity: { server: sha256, runtime: sha256 } },
  { integrity: { server: 'sha256-short' } }, { integrity: { server: `sha256-${'a'.repeat(43)}=` } },
  { runtimeImports: { key: 'value' } },
])('rejects unsupported manifest data for %j', override => {
  expect(() => parsePluginManifest({ ...minimal, ...override })).toThrow(expect.objectContaining({
    code: 'plugin.invalid_manifest', details: { issues: expect.any(Array) },
  }))
})

test('rejects duplicate secret names', () => {
  const key = { name: 'apiKey', label: { en: 'API key' } }
  expect(() => parsePluginManifest({
    ...minimal, secrets: [{ ...key, scope: 'tenant' }, { ...key, scope: 'platform' }],
  })).toThrow(expect.objectContaining({ code: 'plugin.invalid_manifest' }))
})

test('supports a client bundle without a server bundle', () => {
  expect(parsePluginManifest({
    ...minimal, entries: { runtime: './runtime.js' }, integrity: { runtime: sha256 },
  }).entries).toEqual({ runtime: './runtime.js' })
})
