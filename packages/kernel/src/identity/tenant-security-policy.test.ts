import { expect, test, vi } from 'vitest'
import type { SqlExecutor } from '../db/pools.js'
import { newId } from '../ids.js'
import { defaultTenantSecurityPolicy, readTenantSecurityPolicy, tenantSecurityPolicySchema, writeTenantMfaPolicy, writeTenantPasswordMinimum, writeTenantSecurityPolicy, writeTenantSessionIdle, writeTenantSessionTtl } from './tenant-security-policy.js'

const tenantId = newId('tnt')
const actorId = newId('usr')

test('keeps current installations open until they add an explicit policy', async () => {
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ policy: {}, revision: '1' }]).mockResolvedValueOnce([])
  const inherited = await readTenantSecurityPolicy({ query }, tenantId, 12)
  expect(inherited).toEqual({ revision: '1', policy: defaultTenantSecurityPolicy(12) })
  expect(inherited?.policy).toMatchObject({ enforceSso: false, allowedMfaMethods: ['totp', 'passkey'], mfa: 'optional', sessionTtlHours: 12 })
  expect(inherited?.policy.passwordPolicy.minLength).toBe(8)
  await expect(readTenantSecurityPolicy({ query }, tenantId, 12)).resolves.toBeNull()
})

test('reads legacy low password minimums without rewriting the stored policy', async () => {
  const stored = { ...defaultTenantSecurityPolicy(12), passwordPolicy: { minLength: 1, disallowBreached: true } }
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ policy: stored, revision: '4' }])
  await expect(readTenantSecurityPolicy({ query }, tenantId, 12))
    .resolves.toMatchObject({ revision: '4', policy: { passwordPolicy: { minLength: 8, disallowBreached: true } } })
  expect(query).toHaveBeenCalledTimes(1)
})

test('normalizes bounded settings and rejects malformed network or MFA policy', () => {
  const defaults = defaultTenantSecurityPolicy(12)
  const policy = { ...defaults, mfa: { requiredForRoles: ['owner'] }, ipAllowlist: ['192.0.2.0/24', '2001:db8::/32'] }
  expect(tenantSecurityPolicySchema.parse(policy)).toEqual(policy)
  expect(tenantSecurityPolicySchema.safeParse({ ...policy, ipAllowlist: ['2001:db8::/129'] }).success).toBe(false)
  expect(tenantSecurityPolicySchema.safeParse({ ...policy, ipAllowlist: ['forms.example.test'] }).success).toBe(false)
  expect(tenantSecurityPolicySchema.safeParse({ ...policy, allowedMfaMethods: [] }).success).toBe(false)
  expect(tenantSecurityPolicySchema.safeParse({ ...policy, mfa: { requiredForRoles: ['owner', 'owner'] } }).success).toBe(false)
})

test('enforces the live platform limit, rejects stale writes and audits effective changes', async () => {
  const policy = defaultTenantSecurityPolicy(12)
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ policy, revision: '4' }])
  await expect(readTenantSecurityPolicy({ query }, tenantId, 8)).resolves.toEqual({ revision: '4', policy: { ...policy, sessionTtlHours: 8 } })
  const scope = { tenantId, actorId }
  await expect(writeTenantSecurityPolicy({ query }, scope, '4', policy, 8))
    .rejects.toMatchObject({ code: 'validation.tenant_policy_ttl' })
  expect(query).toHaveBeenCalledTimes(1)
  query.mockResolvedValueOnce([{ policy, revision: '4' }])
  await expect(writeTenantSecurityPolicy({ query }, scope, '3', policy, 12)).rejects.toMatchObject({ code: 'conflict.stale' })
  query.mockResolvedValueOnce([{ policy, revision: '4' }]).mockResolvedValueOnce([])
  await expect(writeTenantSecurityPolicy({ query }, scope, '4', policy, 12)).resolves.toEqual({ revision: '4', policy })
  const changed = { ...policy, enforceSso: true }
  query.mockResolvedValueOnce([{ policy, revision: '4' }]).mockResolvedValueOnce([{ policy: changed, revision: '5' }]).mockResolvedValueOnce([])
  await expect(writeTenantSecurityPolicy({ query }, scope, '4', changed, 12)).resolves.toEqual({ revision: '5', policy: changed })
  expect(query.mock.lastCall?.[1]).toContain('tenant.security_policy_updated')
})

test('updates MFA without changing independent organization policies', async () => {
  const policy = { ...defaultTenantSecurityPolicy(12), enforceSso: true, ipAllowlist: ['192.0.2.0/24'], apiKeyMaxDays: 10 }
  const changed = { ...policy, mfa: { requiredForRoles: ['owner'] }, allowedMfaMethods: ['totp'] as ['totp'] }
  const query = vi.fn<SqlExecutor['query']>().mockResolvedValueOnce([{ policy, revision: '4' }])
    .mockResolvedValueOnce([{ policy: changed, revision: '5' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([])
  await expect(writeTenantMfaPolicy({ query }, { actorId, tenantId }, '4', changed.mfa, changed.allowedMfaMethods, 12))
    .resolves.toEqual({ policy: changed, revision: '5' })
  expect(query.mock.calls[1]?.[1]).toEqual([tenantId, changed])
})

test('stores an organization session override and restores the evolving installation default', async () => {
  const scope = { tenantId, actorId }
  const policy = { ...defaultTenantSecurityPolicy(12), enforceSso: true }
  const overridden = { ...policy, sessionTtlHours: 3 }
  const inherited = { ...policy, sessionTtlInherited: true }
  const query = vi.fn<SqlExecutor['query']>()
  expect(() => writeTenantSessionTtl({ query }, scope, '1', 13, 12)).toThrow(expect.objectContaining({ code: 'validation.tenant_policy_ttl' }))
  expect(query).not.toHaveBeenCalled()

  query.mockResolvedValueOnce([{ policy: inherited, revision: '1' }])
    .mockResolvedValueOnce([{ policy: overridden, revision: '2' }]).mockResolvedValueOnce([])
  await expect(writeTenantSessionTtl({ query }, scope, '1', 3, 12)).resolves.toEqual({ policy: overridden, revision: '2' })
  expect(query.mock.calls[1]?.[1]).toEqual([tenantId, overridden])

  query.mockResolvedValueOnce([{ policy: overridden, revision: '2' }])
    .mockResolvedValueOnce([{ policy: inherited, revision: '3' }]).mockResolvedValueOnce([])
  await expect(writeTenantSessionTtl({ query }, scope, '2', null, 12)).resolves.toEqual({ policy: inherited, revision: '3' })
  query.mockResolvedValueOnce([{ policy: inherited, revision: '3' }])
  await expect(readTenantSecurityPolicy({ query }, tenantId, 24))
    .resolves.toEqual({ revision: '3', policy: { ...inherited, sessionTtlHours: 24 } })
})

test('enables and clears organization inactivity without changing a session duration override', async () => {
  const scope = { tenantId, actorId }
  const policy = { ...defaultTenantSecurityPolicy(12), sessionTtlHours: 4, enforceSso: true }
  const limited = { ...policy, idleTimeoutMinutes: 45 }
  const query = vi.fn<SqlExecutor['query']>()
  query.mockResolvedValueOnce([{ policy, revision: '1' }])
    .mockResolvedValueOnce([{ policy: limited, revision: '2' }]).mockResolvedValueOnce([])
  await expect(writeTenantSessionIdle({ query }, scope, '1', 45, 12)).resolves.toEqual({ policy: limited, revision: '2' })
  expect(query.mock.calls[1]?.[1]).toEqual([tenantId, limited])

  query.mockResolvedValueOnce([{ policy: limited, revision: '2' }])
    .mockResolvedValueOnce([{ policy, revision: '3' }]).mockResolvedValueOnce([])
  await expect(writeTenantSessionIdle({ query }, scope, '2', null, 12)).resolves.toEqual({ policy, revision: '3' })
  expect(query.mock.calls[4]?.[1]).toEqual([tenantId, policy])
})

test('updates only the organization password minimum and retains the breach requirement', async () => {
  const scope = { tenantId, actorId }
  const policy = { ...defaultTenantSecurityPolicy(12), idleTimeoutMinutes: 45,
    passwordPolicy: { minLength: 12, disallowBreached: true } }
  const updated = { ...policy, passwordPolicy: { ...policy.passwordPolicy, minLength: 24 } }
  const query = vi.fn<SqlExecutor['query']>()
  expect(() => writeTenantPasswordMinimum({ query }, scope, '1', 7, 12)).toThrow()
  expect(() => writeTenantPasswordMinimum({ query }, scope, '1', 1_025, 12)).toThrow()
  expect(query).not.toHaveBeenCalled()
  query.mockResolvedValueOnce([{ policy, revision: '1' }])
    .mockResolvedValueOnce([{ policy: updated, revision: '2' }]).mockResolvedValueOnce([])
  await expect(writeTenantPasswordMinimum({ query }, scope, '1', 24, 12)).resolves.toEqual({ policy: updated, revision: '2' })
  expect(query.mock.calls[1]?.[1]).toEqual([tenantId, updated])
  expect(query.mock.lastCall?.[1]).toContain('tenant.security_policy_updated')

  const cleared = { ...updated, passwordPolicy: { minLength: 24, disallowBreached: false } }
  query.mockResolvedValueOnce([{ policy: updated, revision: '2' }])
    .mockResolvedValueOnce([{ policy: cleared, revision: '3' }]).mockResolvedValueOnce([])
  await expect(writeTenantPasswordMinimum({ query }, scope, '2', 24, 12, true)).resolves.toEqual({ policy: cleared, revision: '3' })
  expect(query.mock.calls[4]?.[1]).toEqual([tenantId, cleared])
  expect(query.mock.lastCall?.[1]).toContain('tenant.security_policy_updated')
})
