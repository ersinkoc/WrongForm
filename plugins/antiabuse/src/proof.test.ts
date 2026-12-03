import type { FormProofScope } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { createFormProof } from './proof.js'

const scope = { tenantId: 'tenant', linkId: 'link', versionId: 'version', level: 'low' } as const satisfies FormProofScope
const now = new Date('2030-07-14T09:30:00Z')
const key = new Uint8Array(32).fill(59)
const fixtureChallenge = new Uint8Array(16).fill(77)

const fixtureNonce = 5770
const fixtureChallengeText = 'TU1NTU1NTU1NTU1NTU1NTQ'

test('binds a two-minute challenge to the scope, difficulty and installation key', async () => {
  const claim = vi.fn(async () => true)
  const service = createFormProof(key, claim, () => fixtureChallenge)
  const challenge = await service.issue(scope, now)
  expect(challenge).toMatchObject({ challenge: fixtureChallengeText, difficulty: 16,
    expiresAt: '2030-07-14T09:32:00.000Z' })
  const solution = { ...challenge, nonce: fixtureNonce }
  await expect(service.verify({ ...scope, linkId: 'other' }, solution, now)).resolves.toBe(false)
  await expect(service.verify({ ...scope, versionId: 'other' }, solution, now)).resolves.toBe(false)
  await expect(service.verify({ ...scope, tenantId: 'other' }, solution, now)).resolves.toBe(false)
  await expect(service.verify({ ...scope, level: 'high' }, solution, now)).resolves.toBe(false)
  await expect(service.verify(scope, { ...solution, sig: solution.sig + '=' }, now)).resolves.toBe(false)
  await expect(service.verify(scope, solution, new Date(challenge.expiresAt))).resolves.toBe(false)
  await expect(createFormProof(new Uint8Array(32).fill(60), claim).verify(scope, solution, now)).resolves.toBe(false)
  expect(claim).not.toHaveBeenCalled()
  await expect(service.verify(scope, solution, now)).resolves.toBe(true)
  expect(claim).toHaveBeenCalledOnce()
})

test('checks the hash before claiming the challenge and uses the atomic result for replay rejection', async () => {
  const claim = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)
  const service = createFormProof(key, claim, () => fixtureChallenge)
  const challenge = await service.issue(scope, now)
  const nonce = fixtureNonce
  await expect(service.verify(scope, { ...challenge, nonce: -1 }, now)).resolves.toBe(false)
  await expect(service.verify(scope, { ...challenge, nonce: (nonce + 1) >>> 0 }, now)).resolves.toBe(false)
  expect(claim).not.toHaveBeenCalled()
  const solution = { ...challenge, nonce }
  const attempts = await Promise.all([service.verify(scope, solution, now), service.verify(scope, solution, now)])
  expect(attempts.sort()).toEqual([false, true])
  expect(claim).toHaveBeenCalledTimes(2)
  expect((await service.issue({ ...scope, level: 'high' }, now)).difficulty).toBe(20)
})
