import { expect, test } from 'vitest'
import { createRegistryCatalog } from '../registry/catalog.js'
import { ServiceRegistry } from '../services/registry.js'
import { createServerContext } from './context.js'
import { parsePluginManifest } from './manifest.js'

const saml = {
  metadata: () => '',
  async start() { return { url: 'https://identity.example.test/saml', requestId: '_request' } },
  async verify() { return null },
}
const provider = { name: 'saml', kind: 'primary', saml } as const

function fixture(trust: 'core' | 'platform', approved: boolean) {
  const manifest = parsePluginManifest({
    id: 'auth-fixture', author: 'Test', license: 'MIT', version: '1.0.0', engine: '*', trust,
    displayName: { en: 'SAML fixture' }, description: { en: 'SAML fixture' }, entries: {}, integrity: {},
    contributes: ['authProviders'], permissions: ['identity:saml'],
  })
  const registries = createRegistryCatalog(() => new Set())
  const session = createServerContext(manifest, registries, new ServiceRegistry(), { approvedPermissions: new Set(approved ? ['identity:saml'] : []) })
  return { session, providers: registries.authProviders }
}

test.each([['platform', true], ['core', false]] as const)('rejects SAML registration from %s trust with approval %s', (trust, approved) => {
  const { session } = fixture(trust, approved)
  expect(() => session.context.authProviders?.register(provider))
    .toThrow(expect.objectContaining({ code: 'plugin.permission_denied' }))
})

test('requires a complete primary provider under the SAML permission', () => {
  const { session, providers } = fixture('core', true)
  expect(() => session.context.authProviders?.register({ ...provider, kind: 'mfa' }))
    .toThrow(expect.objectContaining({ code: 'plugin.invalid_auth_provider' }))
  session.context.authProviders?.register(provider)
  expect(providers.get('auth-fixture/saml')).toMatchObject({ kind: 'primary', saml })
})
