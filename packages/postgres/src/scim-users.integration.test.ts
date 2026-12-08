import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps directory users, groups and membership links within their organization', async () => {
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
    const group = newId('scg')
    const peerGroup = newId('scg')
    const membership = (accountScope: string, groupId: string, directoryUser: unknown) =>
      database.withTenant(accountScope, tx => tx.query(`
        INSERT INTO core.scim_group_members (tenant_id,group_id,directory_user_id) VALUES ($1,$2,$3)
        RETURNING group_id,directory_user_id,removed_at
      `, [accountScope, groupId, typeof directoryUser === 'string' ? directoryUser : 'missing']))
    await pool.query(`
      INSERT INTO core.scim_groups (id,tenant_id,display_name) VALUES ($1,$3,'Operations'), ($2,$4,'Operations')
    `, [group, peerGroup, tenantId, otherTenant])
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.scim_groups (id,tenant_id,display_name) VALUES ($1,$2,'OPERATIONS')
    `, [newId('scg'), tenantId]))).rejects.toMatchObject({ code: '23505' })
    await expect(membership(tenantId, peerGroup, main?.id)).rejects.toMatchObject({ code: '23503' })
    await expect(membership(tenantId, group, other?.id)).rejects.toMatchObject({ code: '23503' })
    expect(await membership(tenantId, group, main?.id)).toEqual([{ group_id: group, directory_user_id: main?.id, removed_at: null }])
    const members = (scope: string) => database.withTenant(scope, tx => tx.query('SELECT group_id FROM core.scim_group_members WHERE removed_at IS NULL'))
    expect(await members(otherTenant)).toEqual([])
    await database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.scim_group_members SET removed_at = statement_timestamp() WHERE tenant_id = $1 AND group_id = $2
    `, [tenantId, group]))
    expect(await members(tenantId)).toEqual([])
    await database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.scim_group_members SET removed_at = NULL WHERE tenant_id = $1 AND group_id = $2
    `, [tenantId, group]))
    expect(await members(tenantId)).toEqual([{ group_id: group }])
    const removed = await database.withTenant(tenantId, tx => tx.query(`
      UPDATE core.scim_users SET deleted_at = statement_timestamp() WHERE tenant_id = $1 AND user_id = $2 RETURNING id,deleted_at
    `, [tenantId, user]))
    expect(removed).toEqual([{ id: main?.id, deleted_at: expect.any(Date) }])
    expect(await list(otherTenant)).toEqual([other])
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.scim_users WHERE tenant_id = $1', [tenantId])))
      .rejects.toMatchObject({ code: '42501' })
  })
})
