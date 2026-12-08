import { bindOutbox, EventCatalog, newId, readTenantPermissions, runCoreMigrations } from '@wrongform/kernel'
import type { FederatedRoleMapping } from '@wrongform/kernel'
import { applyOidcMembership } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('admits OIDC members and synchronizes only managed grants', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, roleId } = await seedRealtimeForm(pool, Buffer.alloc(32, 157))
    const userId = newId('usr')
    const workspaceId = newId('ws')
    const viewerId = newId('rol')
    await pool.query(`INSERT INTO core.users (id, email, name) VALUES ($1,'member@example.test','OIDC Member')`, [userId])
    await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'viewer','Viewer',ARRAY['forms:read'])`, [viewerId, tenantId])
    await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'OIDC workspace')`, [workspaceId, tenantId])
    await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
      VALUES ($1,$2,$3,'user',$4,ARRAY['documents:read'])`, [newId('grt'), tenantId, workspaceId, userId])
    const mapping: FederatedRoleMapping = {
      source: 'group', attribute: 'groups', rules: [{ equals: 'edit', roleKey: 'editor', workspaceGrants: [{ workspaceId, permissions: ['submissions:read'] }] }],
      defaultRoleKey: 'viewer', syncOnLogin: true,
    }
    const catalog = new EventCatalog()
    function apply(groups: string[], configuration = mapping) {
      return database.withPlatform('identity', sql => applyOidcMembership(bindOutbox(sql, catalog, {
        tenantId, actor: { kind: 'user', id: userId }, requestId: newId('req'), now: new Date(),
      }), tenantId, userId, configuration, { groups }))
    }
    await pool.query(`UPDATE core.plans SET limits = '{"members":1}' WHERE id = 'realtime-test'`)
    await expect(apply(['edit'])).rejects.toMatchObject({ code: 'quota.members' })
    await pool.query(`UPDATE core.plans SET limits = '{}' WHERE id = 'realtime-test'`)
    await expect(apply(['edit'])).resolves.toMatchObject({ roleId })
    await expect(apply(['edit'])).resolves.toMatchObject({ roleId })
    await expect(apply([], { ...mapping, syncOnLogin: false })).resolves.toMatchObject({ roleId })
    await expect(apply([])).resolves.toMatchObject({ roleId: viewerId })
    const permissions = await database.withTenant(tenantId, tx => readTenantPermissions(tx, userId, tenantId))
    expect(permissions?.workspaces.get(workspaceId)).toEqual(new Set(['documents:read']))
    await expect(pool.query(`SELECT oidc_managed, revoked_at IS NULL AS live FROM core.workspace_grants
      WHERE tenant_id = $1 AND principal_id = $2 ORDER BY oidc_managed`, [tenantId, userId])).resolves.toEqual([
      { oidc_managed: false, live: true }, { oidc_managed: true, live: false },
    ])
    const count = await pool.query(`SELECT type, count(*)::int AS count FROM core.outbox WHERE tenant_id = $1 GROUP BY type ORDER BY type`, [tenantId])
    expect(count).toEqual([{ type: 'member.joined', count: 1 }, { type: 'member.updated', count: 1 }, { type: 'workspace.grants_changed', count: 2 }])
    await pool.query(`UPDATE core.roles SET key = 'owner', is_system = true WHERE tenant_id = $1 AND id = $2`, [tenantId, viewerId])
    await expect(apply(['edit'])).rejects.toMatchObject({ code: 'conflict.last_owner' })
    for (const status of ['invited', 'removed']) {
      await pool.query('UPDATE core.memberships SET status = $3 WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId, status])
      await expect(apply(['edit'])).rejects.toMatchObject({ code: 'auth.forbidden' })
    }
  })
})
