import { expect, test } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const oidc = {
  async authorizationUrl() { return 'https://identity.example.test/authorize' },
  async verifyCallback() { return null },
}
const provider = { name: 'oidc', kind: 'primary', oidc } as const

function fixture(trust: 'core' | 'platform', approved: boolean) {
  const manifest = parsePluginManifest({
    id: 'auth-fixture', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'OIDC fixture' }, description: { en: 'OIDC fixture' }, entries: {}, integrity: {},
    contributes: ['authProviders'], permissions: ['identity:oidc'],
  })
  const registries = createRegistryCatalog(() => new Set())
  const session = createServerContext(manifest, registries, new ServiceRegistry(), { approvedPermissions: new Set(approved ? ['identity:oidc'] : []) })
  return { session, providers: registries.authProviders }
}

test.each([['platform', true], ['core', false]] as const)('rejects OIDC registration from %s trust with approval %s', (trust, approved) => {
  const { session } = fixture(trust, approved)
  expect(() => session.context.authProviders?.register(provider))
    .toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('registers only a complete primary provider under the OIDC permission', () => {
  const { session, providers } = fixture('core', true)
  expect(() => session.context.authProviders?.register({ ...provider, kind: 'mfa' }))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_auth_provider' }))
  session.context.authProviders?.register(provider)
  expect(providers.get('auth-fixture/oidc')).toMatchObject({ kind: 'primary', oidc })
})
