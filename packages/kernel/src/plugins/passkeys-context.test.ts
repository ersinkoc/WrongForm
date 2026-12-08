import { expect, test } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const passkey = {
  async registrationOptions() { return {} },
  async verifyRegistration() { return null },
  async authenticationOptions() { return {} },
  async verifyAuthentication() { return null },
}
const provider = { name: 'passkey', kind: 'primary', passkey } as const

function fixture(trust: 'core' | 'platform', approved: boolean) {
  const manifest = parsePluginManifest({
    id: 'auth-fixture', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'Passkey fixture' }, description: { en: 'Passkey fixture' }, entries: {}, integrity: {},
    contributes: ['authProviders'], permissions: ['identity:passkeys'],
  })
  const registry = createRegistryCatalog(() => new Set())
  const session = createServerContext(manifest, registry, new ServiceRegistry(), { approvedPermissions: new Set(approved ? ['identity:passkeys'] : []) })
  return { session, providers: registry.authProviders }
}

test.each([['platform', true], ['core', false]] as const)('rejects passkey registration from %s trust with approval %s', (trust, approved) => {
  const { session } = fixture(trust, approved)
  expect(() => session.context.authProviders?.register(provider))
    .toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('registers the complete approved passkey contribution', () => {
  const { session, providers } = fixture('core', true)
  expect(() => session.context.authProviders?.register({ ...provider, kind: 'mfa' }))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_auth_provider' }))
  session.context.authProviders?.register(provider)
  expect(providers.get('auth-fixture/passkey')).toMatchObject({ kind: 'primary', passkey })
})
