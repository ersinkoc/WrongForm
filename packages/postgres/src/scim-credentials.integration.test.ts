import { claimScimCredential, issueScimCredential, newId, revokeScimCredential, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('issues and revokes SCIM credentials inside the active organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const actorId = newId('usr')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('scim-test', 'SCIM test', '{}')")
    await pool.query(`
      INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1, 'scim-test', 'Directory test', 'active', 'scim-test'),
             ($2, 'scim-other', 'Other directory', 'active', 'scim-test')
    `, [tenantId, otherTenant])
    const scoped = { tenantId, actorId }
    const claim = (token: string, scope = tenantId) =>
      database.withTenant(scope, tx => claimScimCredential(tx, token))
    const issue = (name: string, expiresAt: Date | null) =>
      database.withTenant(tenantId, tx => issueScimCredential(tx, { ...scoped, name, expiresAt }))
    await expect(issue('Expired', new Date(0))).rejects.toMatchObject({ code: 'validation.scim_credential' })
    const created = await issue('  Directory  ', null)
    expect(created.name).toBe('Directory')
    expect(created.token.startsWith(created.prefix)).toBe(true)
    const [persisted] = await pool.query('SELECT token_hash, last_used_at FROM core.scim_credentials WHERE id = $1', [created.id])
    expect(persisted).toMatchObject({ token_hash: /^[a-f0-9]{64}$/u, last_used_at: null })
    expect(JSON.stringify(persisted)).not.toContain(created.token)
    expect(await claim(created.token, otherTenant)).toBeNull()
    expect(await claim(created.token.replace(tenantId, otherTenant), otherTenant)).toBeNull()
    expect(await claim(created.token)).toEqual({ tenantId, id: created.id })
    expect(await pool.query('SELECT last_used_at FROM core.scim_credentials WHERE id = $1', [created.id]))
      .toEqual([{ last_used_at: expect.any(Date) }])

    const expired = await issue('Soon expired', new Date(Date.now() + 60_000))
    await pool.query(`
      UPDATE core.scim_credentials SET created_at = statement_timestamp() - interval '1 minute',
        expires_at = statement_timestamp() - interval '30 seconds' WHERE id = $1
    `, [expired.id])
    expect(await claim(expired.token)).toBeNull()
    await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
    expect(await claim(created.token)).toBeNull()
    await expect(issue('Suspended organization', null)).rejects.toMatchObject({ code: 'validation.scim_credential' })
    await pool.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])

    const secondary = await issue('Second directory', null)
    type Claim = Awaited<ReturnType<typeof claimScimCredential>>
    let recordClaim: (claim: Claim) => void = () => {}
    let release = () => {}
    const acquired = new Promise<Claim>(resolve => { recordClaim = resolve })
    const held = new Promise<void>(resolve => { release = resolve })
    const provision = database.withTenant(tenantId, async tx => {
      recordClaim(await claimScimCredential(tx, created.token, 'write'))
      await held
    })
    try {
      expect(await Promise.race([acquired, provision.then(() => null)])).toEqual({ tenantId, id: created.id })
      const tryWrite = (token: string) => database.withTenant(tenantId, async tx => {
        await tx.query("SET LOCAL lock_timeout = '150ms'")
        return claimScimCredential(tx, token, 'write')
      })
      const unknownSecret = 'A'.repeat(43)
      const unknown = `wf_scim_${unknownSecret}.${tenantId}`
      expect(await tryWrite(unknown)).toBeNull()
      await expect(tryWrite(secondary.token)).rejects.toMatchObject({ code: '55P03' })
      await expect(database.withTenant(tenantId, async tx => {
        await tx.query("SET LOCAL lock_timeout = '150ms'")
        return revokeScimCredential(tx, scoped, created.id)
      })).rejects.toMatchObject({ code: '55P03' })
    } finally {
      release()
      await provision
    }

    const revoke = (scope: string) => database.withTenant(scope, tx =>
      revokeScimCredential(tx, { tenantId: scope, actorId }, created.id))
    expect(await revoke(otherTenant)).toBe(false)
    expect(await revoke(tenantId)).toBe(true)
    expect(await revoke(tenantId)).toBe(false)
    expect(await claim(created.token)).toBeNull()
    const audit = await pool.query(`
      SELECT action, data FROM core.audit_log WHERE tenant_id = $1
        AND action LIKE 'scim.credential_%' ORDER BY id
    `, [tenantId])
    expect(audit).toHaveLength(4)
    expect(audit).toContainEqual({ action: 'scim.credential_revoked', data: {} })
    expect(JSON.stringify(audit)).not.toContain(created.token)
  })
})
