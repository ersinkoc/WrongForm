import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps directory users and membership links within their organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const user = newId('usr')
    const peer = newId('usr')
    const memberRole = newId('rol')
    const otherRole = newId('rol')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('scim-users', 'SCIM users', '{}')")
    await pool.query(`
      INSERT INTO core.tenants (id, slug, name, status, plan_id)
      VALUES ($1,'directory-main','Directory','active','scim-users'), ($2,'directory-peer','Other directory','active','scim-users')
    `, [tenantId, otherTenant])
    await pool.query(`
      INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$3,'viewer','Viewer','{}'), ($2,$4,'viewer','Viewer','{}')
    `, [memberRole, otherRole, tenantId, otherTenant])
    await pool.query(`
      INSERT INTO core.users (id,email,name) VALUES ($1,'first@example.test','First'), ($2,'peer@example.test','Peer')
    `, [user, peer])
    await pool.query(`
      INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status)
      VALUES ($1,$4,$6,$8,'active'), ($2,$5,$6,$9,'active'), ($3,$4,$7,$8,'active')
    `, [newId('mem'), newId('mem'), newId('mem'), tenantId, otherTenant, user, peer, memberRole, otherRole])

    const insert = (scope: string, account: string, name: string, externalId: string) => {
      const id = newId('scu')
      return database.withTenant(scope, tx => tx.query(`
        INSERT INTO core.scim_users (id,tenant_id,user_id,user_name,external_id) VALUES ($1,$2,$3,$4,$5) RETURNING id
      `, [id, scope, account, name, externalId]))
    }
    const [main] = await insert(tenantId, user, 'first@example.test', 'directory-001')
    const [other] = await insert(otherTenant, user, 'first@example.test', 'directory-001')
    expect(main?.id).toBeTypeOf('string')
    expect(other?.id).not.toBe(main?.id)
    const list = (scope: string) => database.withTenant(scope, tx => tx.query('SELECT id FROM core.scim_users'))
    expect(await list(tenantId)).toEqual([main])
    expect(await list(otherTenant)).toEqual([other])
    await expect(insert(otherTenant, peer, 'peer@example.test', 'directory-002')).rejects.toMatchObject({ code: '23503' })
    await expect(insert(tenantId, peer, 'first@example.test', 'directory-002')).rejects.toMatchObject({ code: '23505' })
    await expect(insert(tenantId, peer, 'peer@example.test', 'directory-001')).rejects.toMatchObject({ code: '23505' })
    await expect(insert(tenantId, peer, 'PEER@example.test', 'directory-002')).rejects.toMatchObject({ code: '23514' })
    const removed = await database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.scim_users SET deleted_at = statement_timestamp() WHERE tenant_id = $1 AND user_id = $2 RETURNING id,deleted_at
    `, [tenantId, user]))
    expect(removed).toEqual([{ id: main?.id, deleted_at: expect.any(Date) }])
    expect(await list(otherTenant)).toEqual([other])
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.scim_users WHERE tenant_id = $1', [tenantId])))
      .rejects.toMatchObject({ code: '42501' })
  })
})
