import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { resolveWorkflowAssignees } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('resolves workflow assignees using the active workspace, dataset and verified response', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, roleId } = await seedRealtimeForm(pool, Buffer.alloc(32, 63))
    const [form] = await pool.query('SELECT workspace_id AS id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const [member] = await pool.query("SELECT user_id AS id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2", [tenantId, roleId])
    if (typeof form?.id !== 'string' || typeof member?.id !== 'string') expect.unreachable('Missing workflow fixture membership')
    const userId = member.id
    const workspaceId = form.id
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2",
      [tenantId, roleId])
    const restrictedRole = newId('rol')
    const restrictedUser = newId('usr')
    await pool.query("INSERT INTO core.users (id, name, email) VALUES ($1,'Restricted','restricted@example.test')", [restrictedUser])
    await pool.query("INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'restricted','Restricted',ARRAY['forms:read'])",
      [restrictedRole, tenantId])
    await pool.query("INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, restrictedUser, restrictedRole])
    const formVersionId = newId('fv')
    const submissionId = newId('sub')
    const datasetId = newId('ds')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [formVersionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta, respondent_email)
      VALUES ($1,$2,$3,$4,1,'{}','{}','respondent@example.test')`, [submissionId, tenantId, formId, formVersionId])
    await pool.query(`INSERT INTO core.datasets (id, tenant_id, key, name, columns, row_key_column, active_version, row_count)
      VALUES ($1,$2,'directory','Directory','[]','team',2,1)`, [datasetId, tenantId])
    await pool.query("INSERT INTO core.dataset_versions (tenant_id, dataset_id, version, row_count) VALUES ($1,$2,1,1), ($1,$2,2,1)",
      [tenantId, datasetId])
    await pool.query(`INSERT INTO core.dataset_rows (tenant_id, dataset_id, version, row_key, data)
      VALUES ($1,$2,1,'lead','{"manager":"outdated@example.test"}'), ($1,$2,2,'lead','{"manager":"EDITOR@example.test"}')`,
    [tenantId, datasetId])
    const context = { tenantId, workspaceId, submissionId, evaluate: (source: string) => source }
    const resolve = (assignee: Parameters<typeof resolveWorkflowAssignees>[2]) =>
      database.withTenant(tenantId, tx => resolveWorkflowAssignees(tx, context, assignee))
    const dataset = { kind: 'dataset', datasetKey: 'directory', keyExpr: 'lead', column: 'manager' } as const
    expect(await resolve({ kind: 'user', userId })).toEqual([{ type: 'user', id: userId }])
    expect(await resolve({ kind: 'user', userId: restrictedUser })).toEqual([])
    expect(await resolve({ kind: 'role', roleKey: 'editor', mode: 'shared' })).toEqual([{ type: 'role', id: roleId }])
    expect(await resolve({ kind: 'role', roleKey: 'editor', mode: 'each' })).toEqual([{ type: 'user', id: userId }])
    expect(await resolve({ kind: 'role', roleKey: 'restricted', mode: 'shared' })).toEqual([])
    expect(await resolve({ kind: 'expr', expr: 'restricted@example.test' })).toEqual([])
    expect(await resolve({ kind: 'expr', expr: 'outside@example.test' })).toEqual([{ type: 'email', id: 'outside@example.test' }])
    expect(await resolve({ kind: 'email', email: 'outside@example.test' })).toEqual([{ type: 'email', id: 'outside@example.test' }])
    expect(await resolve(dataset)).toEqual([{ type: 'user', id: userId }])
    expect(await resolve({ kind: 'submitter' })).toEqual([])
    await pool.query("UPDATE core.submissions SET verified_email_hash = repeat('0',64) WHERE tenant_id = $1 AND id = $2", [tenantId, submissionId])
    expect(await resolve({ kind: 'submitter' })).toEqual([{ type: 'email', id: 'respondent@example.test' }])
    await pool.query('UPDATE core.datasets SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, datasetId])
    expect(await resolve(dataset)).toEqual([])
  })
})
