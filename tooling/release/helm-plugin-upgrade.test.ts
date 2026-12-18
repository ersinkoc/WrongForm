import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { prepareHelmPluginConfig, stageHelmPluginConfig } from './helm-plugin-upgrade.ts'

const identity = { package: '@wrongform/plugin-auth-magic-link', version: '0.1.1', trust: 'core' }
const previous = { ...identity, permissions: ['identity:magic-links', 'jobs'] }
const candidate = { ...previous, version: '0.1.2', permissions: ['jobs', 'identity:magic-links'] }
const id = 'auth-magic-link'
const config = {
  plugins: [{ id, ...identity }],
  database: { url: 'postgres://fixture-user:fixture-password@example.test/wrongform' },
  masterKey: 'fixture-key',
  settings: { allow: false },
}
const previousLock = { version: 1, plugins: { [id]: previous } }
const candidateLock = { version: 1, plugins: { [id]: candidate, 'new-plugin': candidate } }

test('prepares only installed first-party version changes while preserving all other configuration', () => {
  expect(prepareHelmPluginConfig(config, previousLock, candidateLock)).toEqual({
    ...config, plugins: [{ id, ...identity, version: '0.1.2' }],
  })
  expect(config.plugins[0]?.version).toBe('0.1.1')
  expect(prepareHelmPluginConfig({ ...config, plugins: [] }, previousLock, candidateLock)).toEqual({ ...config, plugins: [] })
})

test.each([
  { ...candidate, permissions: ['jobs'] },
  { ...candidate, permissions: [...candidate.permissions, 'secrets'] },
  { ...candidate, trust: 'platform' },
  { ...candidate, package: '@wrongform/plugin-other' },
  undefined,
])('rejects a changed or missing installed identity or permission set', entry => {
  expect(() => prepareHelmPluginConfig(config, previousLock, { version: 1, plugins: entry ? { [id]: entry } : {} }))
    .toThrow('The candidate lock is incompatible with installed plugin auth-magic-link')
})

test('requires a valid baseline and leaves compatible third-party entries pinned', () => {
  expect(() => prepareHelmPluginConfig({ ...config, plugins: [{ id, ...identity, version: '0.0.1' }] },
    previousLock, candidateLock)).toThrow('The baseline lock is incompatible with installed plugin auth-magic-link')
  expect(() => prepareHelmPluginConfig({ ...config, plugins: [...config.plugins, ...config.plugins] },
    previousLock, candidateLock)).toThrow('Invalid installed plugin list')
  const platform = { ...identity, trust: 'platform' }
  const thirdPartyConfig = { ...config, plugins: [{ id, ...platform }] }
  const lock = { version: 1, plugins: { [id]: { ...platform, permissions: previous.permissions } } }
  expect(prepareHelmPluginConfig(thirdPartyConfig, lock, lock)).toEqual(thirdPartyConfig)
  expect(() => prepareHelmPluginConfig(thirdPartyConfig, lock, { version: 1,
    plugins: { [id]: { ...lock.plugins[id], version: '0.1.2' } } }))
    .toThrow('The candidate lock is incompatible with installed plugin auth-magic-link')
})

test('writes a private new output and leaves the input and existing output intact', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wrongform-helm-plugin-config-'))
  const paths = ['config.json', 'previous.json', 'candidate.json', 'output.json'].map(file => join(dir, file))
  const [input, original, next, output] = paths as [string, string, string, string]
  try {
    const text = JSON.stringify(config)
    writeFileSync(input, text)
    writeFileSync(original, JSON.stringify(previousLock))
    writeFileSync(next, JSON.stringify(candidateLock))
    stageHelmPluginConfig(input, original, next, output)
    const prepared = readFileSync(output, 'utf8')
    expect(JSON.parse(prepared)).toEqual(prepareHelmPluginConfig(config, previousLock, candidateLock))
    expect(statSync(output).mode & 0o777).toBe(0o600)
    expect(() => stageHelmPluginConfig(input, original, next, output)).toThrow()
    expect(readFileSync(output, 'utf8')).toBe(prepared)
    expect(readFileSync(input, 'utf8')).toBe(text)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
