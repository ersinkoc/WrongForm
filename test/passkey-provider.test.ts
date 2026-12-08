import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from '@playwright/test'
import { expect, test } from 'vitest'
import { passkeyProvider } from '../plugins/auth-passkey/src/verify.js'

const challenge = 'A'.repeat(43)
const otherChallenge = 'E'.repeat(42) + 'A'
const rpId = 'localhost'

test('uses the original challenge and requires a discoverable credential verified by its owner', async () => {
  const options = await passkeyProvider.registrationOptions({
    challenge, rpId, userId: 'usr_example', userName: 'passkey@example.test', displayName: 'Passkey fixture', excludedCredentials: [],
  })
  expect(options).toMatchObject({ challenge, rp: { id: rpId }, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })
  expect(await passkeyProvider.authenticationOptions({ challenge: otherChallenge, rpId }))
    .toMatchObject({ challenge: otherChallenge, rpId, userVerification: 'required' })
  expect(await passkeyProvider.verifyRegistration({ challenge, rpId, origin: 'https://forms.example.test', response: {} })).toBeNull()
})

test('verifies a Chromium passkey registration and assertion with the configured origin', async () => {
  const local = createServer((_request, reply) => {
    reply.writeHead(200, { 'Content-Type': 'text/html' })
    reply.end('<!doctype html><title>Passkey fixture</title>')
  })
  local.listen(0, 'localhost')
  await once(local, 'listening')
  const address = local.address()
  const origin = 'http://localhost:' + (address && typeof address !== 'string' ? address.port : expect.unreachable('Expected fixture port'))

  try {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('WebAuthn.enable')
      await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
        protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
        isUserVerified: true, automaticPresenceSimulation: true,
      } })
      await page.goto(origin)
      const register = await passkeyProvider.registrationOptions({
        challenge, rpId, userId: 'usr_example', userName: 'passkey@example.test', displayName: 'Passkey fixture', excludedCredentials: [],
      })
      const attestation = await page.evaluate(async options => {
        const input = JSON.parse(options)
        const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(input) })
        if (!(credential instanceof PublicKeyCredential)) throw new Error('Expected a browser passkey')
        return credential.toJSON()
      }, JSON.stringify(register))
      const context = { challenge, rpId, origin, response: attestation }
      expect(await passkeyProvider.verifyRegistration({ ...context, origin: 'https://forms.example.test' })).toBeNull()
      const credential = await passkeyProvider.verifyRegistration(context) ?? expect.unreachable('Expected verified passkey')
      expect(credential.publicKey.byteLength).toBeGreaterThan(0)
      const login = await passkeyProvider.authenticationOptions({ challenge: otherChallenge, rpId })
      const assertion = await page.evaluate(async options => {
        const input = JSON.parse(options)
        const passkey = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(input) })
        if (!(passkey instanceof PublicKeyCredential)) throw new Error('Expected a browser passkey assertion')
        return passkey.toJSON()
      }, JSON.stringify(login))
      const verification = { challenge: otherChallenge, rpId, origin, response: assertion, credential }
      expect(await passkeyProvider.verifyAuthentication({ ...verification, challenge })).toBeNull()
      expect(await passkeyProvider.verifyAuthentication(verification)).toBeGreaterThan(credential.counter)
    } finally { await browser.close() }
  } finally { await new Promise<void>((resolve, reject) => local.close(error => error ? reject(error) : resolve())) }
}, 25_000)
