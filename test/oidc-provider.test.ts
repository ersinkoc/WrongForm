import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { oidcProvider } from '../plugins/auth-oidc/src/protocol.js'

const issuer = 'https://identity.example.test'
const callback = 'https://forms.example.test/api/v1/auth/oidc/fixture/callback'
const client = { issuer, clientId: 'wrongform', clientSecret: 'fixturesecret', redirectUri: callback, scopes: ['email'] }
const verifier = 'a'.repeat(43)
const nonce = 'b'.repeat(43)
const state = 'tnt_' + '0'.repeat(26) + '.' + 'c'.repeat(43)
const proof = { state, nonce, codeVerifier: verifier, callbackUrl: callback + '?' + new URLSearchParams({ state, code: 'fixture-code' }) }
const challenge = createHash('sha256').update(verifier).digest('base64url')
const signing = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const safeMetadata = {
  issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/jwks',
  response_types_supported: ['code'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
}

function provider({ metadata = safeMetadata, key = signing.privateKey, tokenNonce = nonce } = {}) {
  const now = Math.floor(Date.now() / 1000)
  const payload = {
    iss: issuer, sub: 'provider-user', aud: client.clientId, iat: now, exp: now + 60, nonce: tokenNonce, email_verified: true,
  }
  const header = { alg: 'RS256', kid: 'fixture' }
  const body = [header, payload].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')
  const idToken = body + '.' + sign('sha256', Buffer.from(body), key).toString('base64url')
  return vi.fn(async (target: URL, init: RequestInit) => {
    expect(init.redirect).toBe('error')
    if (target.href === issuer + '/.well-known/openid-configuration') return Response.json(metadata)
    if (target.href === issuer + '/jwks') return Response.json({ keys: [{ ...signing.publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256' }] })
    if (target.href === issuer + '/token') {
      expect(init.method).toBe('POST')
      expect(new Headers(init.headers).get('authorization')).toBe('Basic ' + Buffer.from('wrongform:fixturesecret').toString('base64'))
      expect(init.body?.toString()).toContain('code_verifier=' + verifier)
      expect(init.body?.toString()).toContain('grant_type=authorization_code')
      return Response.json({ access_token: 'fixture-access', id_token: idToken, token_type: 'Bearer' })
    }
    return expect.unreachable('The OIDC provider made an unexpected request')
  })
}

test('builds a PKCE S256 request and returns only verified identity claims after the exchange', async () => {
  const fetch = provider()
  const authorization = new URL(await oidcProvider.authorizationUrl(client, { state, nonce, codeChallenge: challenge }, fetch))
  expect(authorization.origin + authorization.pathname).toBe(issuer + '/authorize')
  expect(Object.fromEntries(authorization.searchParams)).toMatchObject({
    client_id: client.clientId, redirect_uri: callback, response_type: 'code', scope: 'openid email',
    state, nonce, code_challenge_method: 'S256', code_challenge: challenge,
  })
  expect(authorization.href).not.toContain(client.clientSecret)
  const result = await oidcProvider.verifyCallback(client, proof, fetch)
  expect(result).toMatchObject({ issuer, subject: 'provider-user', claims: { email_verified: true } })
  expect(result).not.toHaveProperty('access_token')
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toContain('/jwks')
})

test('rejects mismatched callback binding, nonce, issuer and signature', async () => {
  for (const [candidate, fetch] of [
    [{ ...proof, callbackUrl: proof.callbackUrl.replace('/fixture/', '/wrong/') }, provider()],
    [{ ...proof, state: state.slice(0, -1) + 'd' }, provider()],
    [proof, provider({ tokenNonce: 'd'.repeat(43) })],
    [proof, provider({ key: other.privateKey })],
    [proof, provider({ metadata: { ...safeMetadata, issuer: 'https://another.example.test' } })],
  ] as const) {
    await expect(oidcProvider.verifyCallback(client, candidate, fetch)).resolves.toBeNull()
  }
})

test('rejects an untrusted exchange origin before sending credentials', async () => {
  const fetch = provider({ metadata: { ...safeMetadata, token_endpoint: 'https://another.example.test/token' } })
  await expect(oidcProvider.verifyCallback(client, proof, fetch)).resolves.toBeNull()
  expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([issuer + '/.well-known/openid-configuration'])
})
