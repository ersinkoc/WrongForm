import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { SecretKeyRing } from '../security/secrets.js'
import { createOidcLoginStates, oidcStateTenant } from './oidc-login-states.js'
import { createOpaqueToken, digestOpaqueToken } from './session-tokens.js'

const tenantId = newId('tnt')
const binding = { tenantId, providerId: newId('oid'), providerRevision: '1' }
const invalid = { code: 'auth.invalid_oidc_state' }
const keys = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 92) }])

function fixture() {
  const query = vi.fn<SqlExecutor['query']>()
  const states = createOidcLoginStates({
    withTenant(id, run) {
      expect(id).toBe(tenantId)
      return run({ query })
    },
  }, keys)
  return { states, query }
}

test('stores only hashed browser proof and a scoped encrypted PKCE verifier', async () => {
  const { states, query } = fixture()
  const returnTo = '/admin/forms?from=sign-in'
  query.mockResolvedValueOnce([{ state_hash: 'stored' }])
  const issued = await states.issue({ ...binding, returnTo })
  expect(oidcStateTenant(issued.state)).toBe(tenantId)
  const stored = query.mock.calls[0]?.[1]
  expect(stored).toEqual([
    digestOpaqueToken(issued.state), tenantId, binding.providerId, binding.providerRevision, digestOpaqueToken(issued.browserProof),
    issued.nonce, expect.any(Uint8Array), 1, returnTo, null,
  ])
  query.mockResolvedValueOnce([{ state_hash: digestOpaqueToken(issued.state) }]).mockResolvedValueOnce([
    { nonce: issued.nonce, verifier: stored?.[6], keyVersion: 1, returnTo, startedAt: new Date(), reauthentication: null },
  ])
  const claimed = await states.consume(binding, issued.state, issued.browserProof)
  expect(query.mock.calls[1]?.[0]).toContain('FOR UPDATE')
  expect(claimed).toMatchObject({ nonce: issued.nonce, returnTo })
  expect(createHash('sha256').update(claimed.codeVerifier).digest('base64url')).toBe(issued.codeChallenge)
})

test('rejects unsafe destinations, inactive tenants and unavailable proofs', async () => {
  const { states, query } = fixture()
  for (const returnTo of ['//other.example.test/admin', '/admin/../welcome', '/admin#external', '/admin\\example']) {
    await expect(states.issue({ ...binding, returnTo })).rejects.toThrow()
  }
  expect(oidcStateTenant('not a state')).toBeNull()
  await expect(states.consume(binding, 'not a state', 'invalid')).rejects.toMatchObject(invalid)
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ state_hash: 'locked' }]).mockResolvedValueOnce([])
  await expect(states.issue({ ...binding, returnTo: '/admin' })).rejects.toMatchObject(invalid)
  const state = tenantId + '.' + createOpaqueToken()
  const proof = createOpaqueToken()
  await expect(states.consume(binding, state, proof)).rejects.toMatchObject(invalid)
  await expect(states.consume(binding, state, proof)).rejects.toMatchObject(invalid)
})
