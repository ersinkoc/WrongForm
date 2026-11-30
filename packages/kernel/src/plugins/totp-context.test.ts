import { expect, test, vi } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const proof = { token: 'token', csrfToken: 'csrf' }

function fixture(trust: 'core' | 'platform', approved: boolean) {
  const manifest = parsePluginManifest({
    id: 'auth-fixture', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'Auth fixture' }, description: { en: 'Auth fixture' }, entries: {}, integrity: {},
    contributes: ['authProviders'], permissions: ['identity:totp'],
  })
  const totp = {
    setup: vi.fn(async () => ({ secret: 'seed', uri: 'otpauth:', expiresAt: '2026-12-01T00:00:00Z' })),
    confirm: vi.fn(async () => ({ ...proof, recoveryCodes: [] })), verify: vi.fn(async () => proof), remove: vi.fn(async () => {}),
  }
  const registry = createRegistryCatalog(() => new Set())
  const session = createServerContext(manifest, registry, new ServiceRegistry(), {
    approvedPermissions: new Set(approved ? ['identity:totp'] : []), totp,
  })
  return { session, totp, registry: registry.authProviders }
}

test.each([['platform', true], ['core', false]] as const)('guards TOTP capability for %s trust and approval %s', (trust, approved) => {
  const { session, totp } = fixture(trust, approved)
  expect(() => session.context.totp).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
  expect(() => session.context.authProviders?.register({ name: 'totp', kind: 'mfa', totp }))
    .toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('provides TOTP only to an approved MFA provider and ends the capability on revocation', async () => {
  const { session, totp, registry } = fixture('core', true)
  const context = session.context.totp ?? expect.unreachable('Expected a TOTP facade')
  const remove = context.remove ?? expect.unreachable('Expected TOTP removal support')
  expect(() => session.context.authProviders?.register({ name: 'totp', kind: 'primary', totp }))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_auth_provider' }))
  session.context.authProviders?.register({ name: 'totp', kind: 'mfa', totp })
  expect(registry.get('auth-fixture/totp')).toMatchObject({ kind: 'mfa' })
  session.seal()
  await context.setup(proof)
  await context.confirm(proof, '123456')
  await context.verify(proof, 'ses_fixture', '123456')
  await remove(proof, '123456')
  expect(totp.setup).toHaveBeenCalledExactlyOnceWith(proof)
  expect(totp.confirm).toHaveBeenCalledExactlyOnceWith(proof, '123456')
  expect(totp.verify).toHaveBeenCalledExactlyOnceWith(proof, 'ses_fixture', '123456')
  expect(totp.remove).toHaveBeenCalledExactlyOnceWith(proof, '123456')
  session.revoke()
  await expect(context.verify(proof, 'ses_fixture', '123456')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(remove(proof, '123456')).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})
