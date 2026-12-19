import { expect, test, vi } from 'vitest'
import { RequestContextStore } from '../context/request-context.js'
import type { RequestContext } from '../context/request-context.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { createServerContext } from '../plugins/context.js'
import { parsePluginManifest } from '../plugins/manifest.js'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { SecretKeyRing, SecretStore } from './secrets.js'

const current = { version: 2, key: new Uint8Array(32).fill(99) }
const previous = { version: 1, key: new Uint8Array(32).fill(50) }
const tenantId = 'tnt_00000000000000000000000001'
const owner = 'demo-plugin'
const address = { tenantId, owner, name: 'apiKey' }

test('reads old keys, uses the active version for writes and authenticates the scope', () => {
  const original = new SecretKeyRing(1, [previous])
  const rotated = new SecretKeyRing(2, [previous, current])
  const { ciphertext, keyVersion } = original.encrypt(address, 'örnek')
  expect(keyVersion).toBe(1)
  expect(rotated.decrypt(address, ciphertext, 1)).toBe('örnek')
  expect(rotated.encrypt(address, 'örnek').keyVersion).toBe(2)
  expect(original.encrypt(address, 'örnek').ciphertext).not.toEqual(ciphertext)
  const empty = rotated.encrypt(address, '')
  expect(rotated.decrypt(address, empty.ciphertext, empty.keyVersion)).toBe('')
  for (const scope of [{ ...address, name: 'other' }, { ...address, owner: 'foreign' }, { ...address, tenantId: null }]) {
    expect(() => rotated.decrypt(scope, ciphertext, 1)).toThrow(expect.objectContaining({ code: 'secret.invalid_ciphertext' }))
  }
  expect(() => rotated.decrypt(address, ciphertext, 2)).toThrow(expect.objectContaining({ code: 'secret.invalid_ciphertext' }))
  expect(() => new SecretKeyRing(2, [current]).decrypt(address, ciphertext, 1))
    .toThrow(expect.objectContaining({ code: 'secret.key_unavailable' }))
  const damaged = ciphertext.slice()
  damaged[15] = (damaged[15] ?? 0) ^ 1
  expect(() => rotated.decrypt(address, damaged, 1)).toThrow(expect.objectContaining({ code: 'secret.invalid_ciphertext' }))
  expect(() => rotated.decrypt(address, new Uint8Array(4), 1)).toThrow(expect.objectContaining({ code: 'secret.invalid_ciphertext' }))
})

test('rejects missing, duplicate, malformed or nonpositive key versions', () => {
  const invalid = expect.objectContaining({ code: 'secret.invalid_key_ring' })
  expect(() => new SecretKeyRing(2, [previous])).toThrow(invalid)
  expect(() => new SecretKeyRing(2, [current, current])).toThrow(invalid)
  expect(() => new SecretKeyRing(2, [{ ...current, key: new Uint8Array(31) }])).toThrow(invalid)
  expect(() => new SecretKeyRing(0, [{ ...current, version: 0 }])).toThrow(invalid)
})

function fixture(approved = true) {
  const ring = new SecretKeyRing(2, [current])
  const query = vi.fn<SqlExecutor['query']>().mockImplementation(async (_sql, args) => {
    const platform = args?.[0] === null
    const { ciphertext, keyVersion } = ring.encrypt(platform ? { tenantId: null, owner, name: 'signingKey' } : address,
      platform ? 'platform-value' : 'tenant-value')
    return [{ ciphertext, key_version: keyVersion }]
  })
  const withPlatform = vi.fn()
  const withTenant = vi.fn()
  const db: DatabasePools = {
    withTenant(id, run) { withTenant(id); return run({ query }) },
    withPlatform(operation, run) { withPlatform(operation); return run({ query }) },
    async close() {},
  }
  const requests = new RequestContextStore()
  const store = new SecretStore(db, ring)
  const manifest = parsePluginManifest({
    id: owner, version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
    displayName: { en: 'Test' }, description: { en: 'Fixture' }, entries: {}, integrity: {},
    permissions: ['secrets'],
    secrets: ['apiKey', 'signingKey'].map((name, index) => ({
      name, label: { en: name }, scope: index === 0 ? 'tenant' : 'platform',
    })),
  })
  const services = new ServiceRegistry()
  const session = createServerContext(manifest, createRegistryCatalog(() => new Set()), services, {
    secrets: store, requests, approvedPermissions: new Set(approved ? ['secrets'] : []),
  })
  return { store, session, services, requests, withPlatform, withTenant, query }
}

test('preserves the original tenant secret revision when comparing concurrent writes', async () => {
  const { store, query } = fixture()
  const revision = await store.revisionWithin({ query }, address)
  expect(revision).not.toBeNull()
  query.mockClear()
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'secret' }]).mockResolvedValueOnce([])
  await expect(store.putIfCurrentWithin({ query }, address, 'stale replacement', revision)).resolves.toBe(false)
  await expect(store.putIfCurrentWithin({ query }, address, 'first write', null)).resolves.toBe(true)
  await expect(store.putIfCurrentWithin({ query }, address, 'late first write', null)).resolves.toBe(false)
  expect(query.mock.calls[0]?.[0]).toContain('AND ciphertext = $6::bytea AND key_version = $7')
  expect(query.mock.calls[0]?.[1]?.slice(-2)).toEqual([revision?.ciphertext, revision?.key_version])
  expect(query.mock.calls[1]?.[0]).toContain('ON CONFLICT (tenant_id, owner, name) DO NOTHING')
  expect(query.mock.calls.every(([, args]) => args?.[0] === tenantId && args[1] === owner && args[2] === address.name)).toBe(true)
  query.mockResolvedValueOnce([])
  await expect(store.revisionWithin({ query }, address)).resolves.toBeNull()
})

test('registers validators only for the owning plugin’s declared tenant secret', async () => {
  const { session, services } = fixture()
  const { register } = session.context.tenantSecretValidators ?? expect.unreachable('Expected a secret validator facade')
  const validate = vi.fn((value: string) => value === 'synthetic secret')
  const denied = expect.objectContaining({ code: 'plugin.permission_denied' })
  expect(() => register('undeclared', validate)).toThrow(denied)
  expect(() => register('signingKey', validate)).toThrow(denied)
  register(address.name, validate)
  expect(() => register(address.name, validate)).toThrow(expect.objectContaining({ code: 'plugin.duplicate_secret_validator' }))
  session.seal()
  const registered = services.tenantSecretValidator(owner, address.name) ?? expect.unreachable('Expected the registered validator')
  const signal = new AbortController().signal
  await expect(registered('synthetic secret', signal)).resolves.toBe(true)
  expect(validate).toHaveBeenCalledExactlyOnceWith('synthetic secret', signal)
  expect(services.tenantSecretValidator('another-plugin', address.name)).toBeUndefined()
  session.revoke()
  await expect(registered('synthetic secret', signal)).rejects.toThrow(denied)
  services.unregisterPlugin(owner)
  expect(services.tenantSecretValidator(owner, address.name)).toBeUndefined()
})

test('routes approved secrets to explicit tenant and owner filters and revokes cached access', async () => {
  const { session, requests, query, withTenant, withPlatform } = fixture()
  const { get } = session.context.secrets ?? expect.unreachable('Expected a secret facade')
  const scope: RequestContext = {
    tenantId, requestId: 'req_fixture', now: new Date(), actor: { kind: 'system' }, locale: 'en',
    permissions: { tenant: new Set(), workspaces: new Map() },
  }
  await expect(get('undeclared')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(get('apiKey')).rejects.toMatchObject({ code: 'request.no_context' })
  await expect(get('signingKey', tenantId)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await requests.run(scope, async () => {
    await expect(get('apiKey', 'another-tenant')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
    await expect(get('apiKey', tenantId)).resolves.toBe('tenant-value')
  })
  await expect(get('signingKey')).resolves.toBe('platform-value')
  expect(withTenant).toHaveBeenCalledExactlyOnceWith(tenantId)
  expect(withPlatform).toHaveBeenCalledExactlyOnceWith('plugins')
  expect(query.mock.calls.map(([, args]) => args)).toEqual([[tenantId, owner, 'apiKey'], [null, owner, 'signingKey']])
  session.revoke()
  await expect(get('signingKey')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  expect(() => fixture(false).session.context.secrets).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('stores only ciphertext and preserves absent rows', async () => {
  const { store, query } = fixture()
  query.mockResolvedValueOnce([])
  await expect(store.get(address)).resolves.toBeNull()
  await store.put(address, 'private-value')
  expect(query.mock.lastCall?.[1]).toEqual([
    expect.stringMatching(/^scr_/), tenantId, owner, 'apiKey', expect.any(Uint8Array), 2,
  ])
  query.mockResolvedValueOnce([{ ciphertext: 'invalid', key_version: 2 }])
  await expect(store.get(address)).rejects.toMatchObject({ code: 'secret.invalid_ciphertext' })
})

test('reads an explicitly scoped secret within the caller transaction', async () => {
  const { store, query, withTenant, withPlatform } = fixture()
  await expect(store.getWithin({ query }, address)).resolves.toBe('tenant-value')
  expect(query.mock.lastCall?.[1]).toEqual([tenantId, owner, 'apiKey'])
  expect(withTenant).not.toHaveBeenCalled()
  expect(withPlatform).not.toHaveBeenCalled()
})

test('opens a stored version-one secret after sharing the AES-GCM codec', () => {
  const ring = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 74) }])
  const scope = { tenantId: 'tnt_01ARZ3NDEKTSV4RRFFQ69G5FAV', owner: 'fixture', name: 'migration-vector' }
  const encrypted = Buffer.from('0148131038d2ad23257ad68bd0f038e19e0568641a16426028b14029ce0bd0a81c07d4e1b117274e3d652d15e3c25df86d', 'hex')
  expect(ring.decrypt(scope, encrypted, 1)).toBe('legacy örnek değer')
})
