import { defaultTenantSecurityPolicy, newId, readTenantSecurityPolicy, runCoreMigrations, writeTenantSecurityPolicy } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('stores a revised security policy in its organization and audits only the winning update', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const tenantId = newId('tnt')
    const peer = newId('tnt')
    const actorId = newId('usr')
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('policy-test','Policy test','{}')")
    await pool.query(`
      INSERT INTO core.tenants (id,slug,name,status,plan_id)
      VALUES ($1,'security-policy','Security policy','active','policy-test'), ($2,'policy-peer','Policy peer','active','policy-test')
    `, [tenantId, peer])
    const defaults = defaultTenantSecurityPolicy(12)
    const read = (scope: string, ttl = 12) => database.withTenant(scope, tx => readTenantSecurityPolicy(tx, tenantId, ttl))
    expect(await read(tenantId)).toEqual({ revision: '1', policy: defaults })
    expect(await read(peer)).toBeNull()
    const proposed = { ...defaults, ipAllowlist: ['192.0.2.0/24'], sessionTtlHours: 8 }
    const change = (scope: string, revision: string, policy = proposed) =>
      database.withTenant(scope, tx => writeTenantSecurityPolicy(tx, { tenantId, actorId }, revision, policy, 12))
    await expect(change(peer, '1')).rejects.toMatchObject({ code: 'tenant.not_found' })
    await expect(change(tenantId, '1', { ...proposed, sessionTtlHours: 13 })).rejects.toMatchObject({ code: 'validation.tenant_policy_ttl' })
    const both = await Promise.allSettled([change(tenantId, '1'), change(tenantId, '1')])
    expect(both.filter(item => item.status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: { revision: '2', policy: proposed } }])
    expect(both.filter(item => item.status === 'rejected')).toEqual([{ status: 'rejected', reason: expect.objectContaining({ code: 'conflict.stale' }) }])
    expect(await read(tenantId, 6)).toEqual({ revision: '2', policy: { ...proposed, sessionTtlHours: 6 } })
    expect(await change(tenantId, '2')).toEqual({ revision: '2', policy: proposed })
    expect(await pool.query("SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND action = 'tenant.security_policy_updated'", [tenantId]))
      .toEqual([{ action: 'tenant.security_policy_updated', data: {} }])
  })
})
