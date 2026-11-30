import { expect, test, vi } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const definition = { name: 'password', kind: 'primary', password: { async verify() { return 'usr_fixture' } } } as const

function fixture(trust: 'core' | 'platform', approved: boolean, contribution = true) {
  const manifest = parsePluginManifest({
    id: 'auth-fixture', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'Auth fixture' }, description: { en: 'Auth fixture' }, entries: {}, integrity: {},
    contributes: contribution ? ['authProviders'] : [], permissions: ['identity:passwords'],
  })
  const registries = createRegistryCatalog(() => new Set())
  const verify = vi.fn(async () => 'usr_fixture')
  const session = createServerContext(manifest, registries, new ServiceRegistry(), {
    approvedPermissions: new Set(approved ? ['identity:passwords'] : []), passwords: { verify },
  })
  return { session, registry: registries.authProviders, verify }
}

test.each([['platform', true], ['core', false]] as const)('guards password capability for %s trust and approval %s', (trust, approved) => {
  const { session } = fixture(trust, approved)
  expect(() => session.context.passwords).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
  expect(() => session.context.authProviders?.register(definition)).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('binds the granted capability to a registered primary provider and the plugin lifetime', async () => {
  const unregistered = fixture('core', true, false)
  expect(() => unregistered.session.context.passwords).toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
  const { session, registry, verify } = fixture('core', true)
  expect(() => session.context.authProviders?.register({ ...definition, kind: 'mfa' }))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_auth_provider' }))
  session.context.authProviders?.register(definition)
  expect(registry.get('auth-fixture/password')).toMatchObject({ pluginId: 'auth-fixture', kind: 'primary' })
  const passwords = session.context.passwords ?? expect.unreachable('Expected the password verifier')
  const credentials = { email: 'person@example.test', password: 'fixture' }
  session.seal()
  await expect(passwords.verify(credentials)).resolves.toBe('usr_fixture')
  expect(verify).toHaveBeenCalledExactlyOnceWith(credentials)
  session.revoke()
  await expect(passwords.verify(credentials)).rejects.toMatchObject({ code: 'plugin.permission_denied' })
})
