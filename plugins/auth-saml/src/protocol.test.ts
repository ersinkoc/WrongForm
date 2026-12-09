import { expect, test, vi } from 'vitest'
import { samlPortalFixture } from './fixtures/saml-portal-response.js'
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
