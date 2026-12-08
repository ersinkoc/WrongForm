import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { claimScimCredential, issueScimCredential, revokeScimCredential, scimCredentialTenant } from './scim-credentials.js'
import { digestOpaqueToken } from './session-tokens.js'

test('SCIM credentials require their own prefix and a canonical tenant address', () => {
  const tenantId = newId('tnt')
  const opaque = 'A'.repeat(43)
  expect(scimCredentialTenant(`wf_scim_${opaque}.${tenantId}`)).toBe(tenantId)
  for (const token of [`wf_live_${opaque}.${tenantId}`, `wf_scim_${opaque}`,
    `wf_scim_${opaque.slice(1)}B.${tenantId}`, `wf_scim_${opaque}.${tenantId}.extra`]) {
    expect(scimCredentialTenant(token)).toBeNull()
  }
})

test('issues a directory credential once, stores a digest and audits the creation', async () => {
  const tenantId = newId('tnt')
  const actorId = newId('usr')
  const now = new Date()
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ createdAt: now }]).mockResolvedValue([])
  const result = await issueScimCredential({ query }, { tenantId, actorId, name: ' Directory ', expiresAt: null })
  expect(result).toMatchObject({ name: 'Directory', createdAt: now, expiresAt: null })
  expect(scimCredentialTenant(result.token)).toBe(tenantId)
  expect(query.mock.calls[0]?.[1]).toEqual([result.id, tenantId, 'Directory', result.prefix, digestOpaqueToken(result.token), actorId, null])
  expect(query.mock.calls[1]?.[1]).toContain('scim.credential_created')
  expect(JSON.stringify(query.mock.calls)).not.toContain(result.token)
  await expect(issueScimCredential({ query }, { tenantId, actorId, name: 'Past', expiresAt: now }))
    .rejects.toMatchObject({ code: 'validation.scim_credential' })
})

test('claims only a live organization credential and audits revocation once', async () => {
  const tenantId = newId('tnt')
  const actorId = newId('usr')
  const id = newId('sct')
  const token = `wf_scim_${'A'.repeat(43)}.${tenantId}`
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: tenantId }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: tenantId }]).mockResolvedValueOnce([{ id }])
    .mockResolvedValueOnce([{ id }]).mockResolvedValue([])
  await expect(claimScimCredential({ query }, 'invalid')).resolves.toBeNull()
  expect(query).not.toHaveBeenCalled()
  await expect(claimScimCredential({ query }, token)).resolves.toBeNull()
  await expect(claimScimCredential({ query }, token)).resolves.toBeNull()
  await expect(claimScimCredential({ query }, token, 'write')).resolves.toEqual({ id, tenantId })
  expect(query.mock.calls[0]?.[0]).toContain('FOR SHARE OF t')
  expect(query.mock.calls[3]?.[0]).toContain('FOR NO KEY UPDATE OF t')
  expect(query.mock.calls[4]?.[1]).toEqual([tenantId, digestOpaqueToken(token)])
  await expect(revokeScimCredential({ query }, { tenantId, actorId }, id)).resolves.toBe(true)
  expect(query.mock.calls[6]?.[1]).toContain('scim.credential_revoked')
  await expect(revokeScimCredential({ query }, { tenantId, actorId }, id)).resolves.toBe(false)
  expect(query).toHaveBeenCalledTimes(8)
})
