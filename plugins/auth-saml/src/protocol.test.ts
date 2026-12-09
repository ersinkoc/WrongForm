import { expect, test, vi } from 'vitest'
import { samlPortalFixture } from './fixtures/saml-portal-response.js'
import { samlReauthenticationFixture } from './fixtures/saml-reauthentication-response.js'
import { samlFixture } from './fixtures/saml-responses.js'
import { samlProvider } from './protocol.js'

const entityId = 'urn:wrongform:saml:fixture'
const identityProviderId = 'https://identity.example.test/saml'
const callbackUrl = 'https://forms.example.test/saml/acs'
const state = 'test-relay-state'
const config = { entityId, identityProviderId, entryPoint: identityProviderId, callbackUrl, certificates: [samlFixture.certificate] }

test('creates SP metadata for a stable entity and requires a secure callback', () => {
  const metadata = samlProvider.metadata({ entityId, callbackUrl })
  expect(metadata).toContain(`entityID="${entityId}"`)
  expect(metadata).toContain(`Location="${callbackUrl}"`)
  expect(metadata).toContain('WantAssertionsSigned="true"')
  expect(() => samlProvider.metadata({ entityId, callbackUrl: 'http://forms.example.test/saml/acs' })).toThrow()
})

test('starts an SP request with a unique ID and the supplied relay state', async () => {
  const { url, requestId } = await samlProvider.start(config, state)
  const redirect = new URL(url)
  expect(redirect.searchParams.get('RelayState')).toBe(state)
  expect(redirect.searchParams.get('SAMLRequest')).toBeTruthy()
  expect(requestId).toMatch(/^_wf_[a-f0-9]{32}$/u)
  expect((await samlProvider.start(config, state)).requestId).not.toBe(requestId)
})

test('asks the SAML provider to authenticate again only for explicit reauthentication', async () => {
  for (const reauthenticate of [false, true]) {
    const { url } = await samlProvider.start(config, state, { reauthenticate })
    const request = new URL(url).searchParams.get('SAMLRequest')
    if (!request) expect.unreachable('Expected the SAML request')
    const bytes = Uint8Array.from(Buffer.from(request, 'base64'))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    const xml = await new Response(stream).text()
    expect(xml.includes('ForceAuthn="true"')).toBe(reauthenticate)
  }
})

test('correlates a signed provider response with its request and signed recipient', async () => {
  const { requestId, startedAt, response, wrongRecipient } = samlFixture
  const proof = { requestId, startedAt: new Date(startedAt), response }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(proof.startedAt)
  try {
    await expect(samlProvider.verify(config, proof)).resolves.toEqual({
      issuer: identityProviderId, subject: 'worker', attributes: { groups: ['editor', 'staff'] },
    })
    await expect(samlProvider.verify({ ...config, certificates: [samlPortalFixture.certificate] }, proof)).resolves.toBeNull()
    const wrongRequest = await samlProvider.start(config, state)
    await expect(samlProvider.verify(config, { ...proof, requestId: wrongRequest.requestId })).resolves.toBeNull()
    await expect(samlProvider.verify(config, { ...proof, response: wrongRecipient })).resolves.toBeNull()
    await expect(samlProvider.verify(config, { ...proof, response: 'ZG9uZQ==' })).resolves.toBeNull()
  } finally { vi.useRealTimers() }
})

test('requires a current signed authentication statement for SAML reauthentication', async () => {
  const { certificate, authenticatedAt, response } = samlReauthenticationFixture
  const trusted = { ...config, certificates: [certificate] }
  const authTime = new Date(authenticatedAt)
  const startedAt = new Date(samlFixture.startedAt)
  const proof = { requestId: samlFixture.requestId, startedAt, response, reauthenticate: true }
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(authTime.getTime() + 2_000))
    await expect(samlProvider.verify(trusted, proof)).resolves.toMatchObject({ authenticatedAt: authTime, subject: 'worker' })
    await expect(samlProvider.verify(trusted, { ...proof, reauthenticate: false })).resolves.not.toHaveProperty('authenticatedAt')
    await expect(samlProvider.verify(config, { ...proof, response: samlFixture.response })).resolves.toBeNull()
    await expect(samlProvider.verify(trusted, { ...proof, startedAt: new Date(authTime.getTime() + 1_000) })).resolves.toBeNull()
    vi.setSystemTime(startedAt)
    await expect(samlProvider.verify(trusted, proof)).resolves.toBeNull()
    vi.setSystemTime(new Date(startedAt.getTime() + 5 * 60_000))
    await expect(samlProvider.verify(trusted, proof)).resolves.toBeNull()
  } finally { vi.useRealTimers() }
})

test('accepts a short-lived signed portal response only at its dedicated destination', async () => {
  const { certificate, response, startedAt } = samlPortalFixture
  const portal = { ...config, certificates: [certificate] }
  const clock = new Date(startedAt)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(clock)
  try {
    await expect(samlProvider.verifyPortal(portal, response)).resolves.toEqual({
      assertionId: '_assertion', validUntil: new Date(clock.getTime() + 120_000),
      issuer: identityProviderId, subject: 'worker', attributes: { groups: ['editor', 'staff'], mail: 'worker@example.test' },
    })
    await expect(samlProvider.verifyPortal({ ...portal, callbackUrl: 'https://forms.example.test/saml/other' }, response)).resolves.toBeNull()
    await expect(samlProvider.verifyPortal({ ...portal, entityId: 'urn:other:service' }, response)).resolves.toBeNull()
    await expect(samlProvider.verifyPortal(config, samlFixture.response)).resolves.toBeNull()
    await expect(samlProvider.verify(portal, { response, requestId: samlFixture.requestId, startedAt: clock })).resolves.toBeNull()
    const modified = Buffer.from(response, 'base64').toString('utf8').replace('worker@example.test', 'wrong@example.test')
    await expect(samlProvider.verifyPortal(portal, Buffer.from(modified).toString('base64'))).resolves.toBeNull()
    vi.setSystemTime(new Date(clock.getTime() + 120_000))
    await expect(samlProvider.verifyPortal(portal, response)).resolves.toBeNull()
  } finally { vi.useRealTimers() }
})
