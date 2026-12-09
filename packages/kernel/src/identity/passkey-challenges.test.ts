import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { createPasskeyChallenges } from './passkey-challenges.js'
import { createOpaqueToken, digestOpaqueToken } from './session-tokens.js'

const origin = 'https://forms.example.test'
const registration = { purpose: 'registration' as const, origin, userId: newId('usr'), sessionId: newId('ses') }
const authentication = { purpose: 'authentication' as const, origin }
const challenge = createOpaqueToken()
const invalid = { code: 'auth.invalid_passkey_challenge' }

function store(query: SqlExecutor['query']) {
  return createPasskeyChallenges({
    withPlatform(operation, run) {
      expect(operation).toBe('identity')
      return run({ query })
    },
  })
}

test('issues a scoped hashed WebAuthn challenge and rejects an invalid or unavailable scope', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: registration.userId }])
    .mockResolvedValueOnce([{ id: registration.sessionId, recent: true }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([])
  const challenges = store(query)
  const proof = await challenges.issue(registration)
  expect(query.mock.calls[2]?.[1]).toEqual([digestOpaqueToken(proof), 'registration', origin, registration.userId, registration.sessionId])
  await expect(challenges.issue(registration)).rejects.toMatchObject(invalid)
  await expect(challenges.issue({ ...authentication, origin: 'http://forms.example.test' })).rejects.toMatchObject(invalid)
  await expect(challenges.consume(authentication, 'invalid', async () => ({ verified: false }))).rejects.toMatchObject(invalid)
})

test('requires a recently established session or second factor before authorizing a registration', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: registration.userId }])
    .mockResolvedValueOnce([{ id: registration.sessionId, recent: false }])
  await expect(store(query).issue(registration)).rejects.toMatchObject({ code: 'auth.passkey_reauthentication_required' })
  expect(query).toHaveBeenCalledTimes(2)
})

test('requires a recent management session still bound to the presented token', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ id: registration.userId }])
    .mockResolvedValueOnce([{ id: registration.sessionId, recent: true }])
    .mockResolvedValueOnce([{ id: registration.userId }]).mockResolvedValueOnce([])
  const challenges = store(query)
  const token = createOpaqueToken()
  await expect(challenges.requireRecentManagementSession({ query }, registration, 'invalid')).rejects
    .toMatchObject({ code: 'auth.unauthenticated' })
  expect(query).not.toHaveBeenCalled()
  await expect(challenges.requireRecentManagementSession({ query }, registration, token)).resolves.toBeUndefined()
  expect(query.mock.lastCall?.[1]).toEqual([registration.sessionId, registration.userId, 'registration', true, digestOpaqueToken(token)])
  await expect(challenges.requireRecentManagementSession({ query }, registration, token)).rejects
    .toMatchObject({ code: 'auth.unauthenticated' })
})

test('returns a successful verifier outcome and rejects missing and invalid assertions', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ challenge_hash: digestOpaqueToken(challenge) }])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([{ challenge_hash: digestOpaqueToken(challenge) }])
  const challenges = store(query)
  await expect(challenges.consume(authentication, challenge, async () => ({ verified: true, value: 'session' }))).resolves.toBe('session')
  await expect(challenges.consume(authentication, challenge, async () => ({ verified: true, value: 'session' }))).rejects.toMatchObject(invalid)
  await expect(challenges.consume(authentication, challenge, async () => ({ verified: false }))).rejects.toMatchObject(invalid)
})

test('audits a rejected assertion only after its second-factor session and challenge match', async () => {
  const scope = { ...registration, purpose: 'mfa' as const }
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ challenge_hash: digestOpaqueToken(challenge) }])
    .mockResolvedValueOnce([{ id: scope.userId }])
    .mockResolvedValueOnce([{ id: scope.sessionId }])
    .mockResolvedValueOnce([])
  const proof = vi.fn(async () => ({ verified: false }) as const)
  const challenges = store(query)
  await expect(challenges.consume(scope, challenge, proof)).rejects.toMatchObject(invalid)
  expect(query).toHaveBeenCalledTimes(1)
  expect(proof).not.toHaveBeenCalled()
  await expect(challenges.consume(scope, challenge, proof)).rejects.toMatchObject(invalid)
  expect(proof).toHaveBeenCalledOnce()
  expect(query.mock.lastCall?.[1]?.slice(1)).toEqual([
    null, null, null, { type: 'user', id: scope.userId }, 'auth.mfa.failed', 'session', scope.sessionId,
    { stage: 'verification', method: 'passkey' },
  ])
})
