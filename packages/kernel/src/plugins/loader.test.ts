import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { discoverPlugins } from './loader.js'

const sources: string[] = []
const server = 'throw new Error("Discovery must not evaluate plugin code")'
const sri = 'sha256-' + createHash('sha256').update(server).digest('base64')
const allowed = { id: 'example-plugin', package: '@test/plugin', version: '1.2.0', trust: 'platform' } as const

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-plugin-'))
  sources.push(directory)
  const root = join(directory, 'node_modules', allowed.package)
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  const writePackage = (version: string) => writeFile(join(root, 'package.json'), JSON.stringify({
    name: allowed.package, version, type: 'module', exports: './dist/server.js',
  }))
  const writeManifest = (override: Readonly<Record<string, unknown>> = {}) => writeFile(
    join(dist, 'plugin.json'),
    JSON.stringify({
      id: allowed.id, version: allowed.version, trust: allowed.trust, engine: '*', author: 'WrongForm', license: 'MIT',
      displayName: { en: 'Example' }, description: { en: 'Example plugin' }, permissions: ['forms:read'],
      entries: { server: './server.js' }, integrity: { server: sri }, ...override,
    }),
  )
  const writeLock = (override: Readonly<Record<string, unknown>> = {}) => writeFile(
    join(directory, 'wrongform.plugins.lock.json'),
    JSON.stringify({
      version: 1,
      plugins: { [allowed.id]: { package: allowed.package, version: allowed.version, trust: allowed.trust, permissions: ['forms:read'], ...override } },
    }),
  )
  await Promise.all([
    writePackage(allowed.version), writeManifest(), writeLock(), writeFile(join(dist, 'server.js'), server),
  ])
  return { directory, dist, writePackage, writeManifest, writeLock }
}

afterEach(async () => {
  await Promise.all(sources.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

test('discovers and verifies a scoped ESM package before executing any entry', async () => {
  const { directory, dist } = await fixture()
  const discovered = await discoverPlugins({ directory, plugins: [
    allowed, { id: 'missing-lock', package: 'missing', version: '1.0.0', trust: 'platform' },
  ] })
  expect(discovered).toEqual([
    {
      state: 'verified', id: allowed.id, manifest: expect.objectContaining({ id: allowed.id, version: allowed.version }),
      directory: dist, packageDirectory: dirname(dist), permissions: new Set(['forms:read']),
    },
    { state: 'failed', id: 'missing-lock', error: expect.objectContaining({ code: 'plugin.lock_mismatch' }) },
  ])
})

test('rejects changes to the configured or installed identity', async () => {
  const { directory, writePackage, writeManifest } = await fixture()
  const discover = (version = '1.2.0') => discoverPlugins({ directory, plugins: [{ ...allowed, version }] })
  await expect(discover('1.2.1')).resolves.toMatchObject([{ error: { code: 'plugin.lock_mismatch' } }])
  await writePackage('1.2.1')
  await expect(discover()).resolves.toMatchObject([{ error: { code: 'plugin.package_mismatch' } }])
  await writePackage('1.2.0')
  await writeManifest({ trust: 'core' })
  await expect(discover()).resolves.toMatchObject([{ error: { code: 'plugin.manifest_mismatch' } }])
})

test('requires approved permissions and rejects modified bundle bytes and escaped artifacts', async () => {
  const { directory, dist, writeManifest } = await fixture()
  const discover = () => discoverPlugins({ directory, plugins: [allowed] })
  await writeManifest({ permissions: ['forms:read', 'files:write'] })
  await expect(discover()).resolves.toMatchObject([{ error: { code: 'plugin.permissions_unapproved' } }])
  await writeManifest()
  const entry = join(dist, 'server.js')
  await writeFile(entry, 'different bytes')
  await expect(discover()).resolves.toMatchObject([{ error: { code: 'plugin.integrity_mismatch' } }])
  await rm(entry)
  const external = join(directory, 'external.js')
  await writeFile(external, server)
  await symlink(external, entry)
  await expect(discover()).resolves.toMatchObject([{ error: { code: 'plugin.artifact_outside_package' } }])
})

test('checks the review list independently of core trust in config and package', async () => {
  const { directory, writeManifest, writeLock } = await fixture()
  await Promise.all([writeManifest({ trust: 'core' }), writeLock({ trust: 'core' })])
  const plugins = [{ ...allowed, trust: 'core' as const }]
  await expect(discoverPlugins({ directory, plugins })).rejects.toMatchObject({ code: 'plugin.unverified_core' })
  const corePackages = new Map([[allowed.id, allowed.package]])
  await expect(discoverPlugins({ directory, plugins, corePackages })).resolves.toMatchObject([{ state: 'verified' }])
})

test('rejects a missing or malformed lock and duplicate configured IDs', async () => {
  const { directory } = await fixture()
  await expect(discoverPlugins({ directory, plugins: [allowed, allowed] })).rejects.toMatchObject({
    code: 'plugin.duplicate_installation',
  })
  const file = join(directory, 'wrongform.plugins.lock.json')
  await writeFile(file, JSON.stringify({ version: 2, plugins: {} }))
  await expect(discoverPlugins({ directory, plugins: [allowed] })).rejects.toMatchObject({ code: 'plugin.invalid_lock' })
  await rm(file)
  await expect(discoverPlugins({ directory, plugins: [allowed] })).rejects.toMatchObject({ code: 'plugin.invalid_lock' })
  await expect(discoverPlugins({ directory, plugins: [] })).resolves.toEqual([])
})
