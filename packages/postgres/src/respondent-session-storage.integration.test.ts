import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps respondent credentials, version, link and draft within the same tenant and form', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 105))
    const otherTenant = newId('tnt')
    const otherWorkspace = newId('ws')
    const otherForm = newId('frm')
    const adjacentForm = newId('frm')
    const version = newId('fv')
    const adjacentVersion = newId('fv')
    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-respondent-test', 'Other', 'active', 'realtime-test')", [otherTenant])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Other')", [otherWorkspace, otherTenant])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'Adjacent', 'adjacent', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
      UNION ALL SELECT $4, $5, $6, 'Other', 'other', 'draft', draft_schema, created_by
      FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, adjacentForm, otherForm, otherTenant, otherWorkspace])
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1, $3, $4, 1, $6::jsonb, 'fixture', '{}', 0, 'test'),
        ($2, $3, $5, 1, $6::jsonb, 'fixture', '{}', 0, 'test')
    `, [version, adjacentVersion, tenantId, formId, adjacentForm, emptySchema('tr')])
    const starts = new Date('2030-01-01T10:00:00Z')
    const until = new Date('2030-01-02T10:00:00Z')
    const issue = (tenant: string, versionId: string, linkedForm: string, hash = 'a'.repeat(64), expires = until) =>
      database.withTenant(tenant, async tx => {
        const id = newId('rs')
        await tx.query(`
          INSERT INTO core.respondent_sessions
            (id, tenant_id, form_id, form_version_id, link_id, token_hash, now_anchor, initial_values, locked_keys,
              locale, started_at, last_seen_at, expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,'tr',$7,$7,$10)
        `, [id, tenant, formId, versionId, 'lnk_public_' + linkedForm, hash, starts, { name: 'Taylor' }, ['name'], expires])
        return id
      })
    await expect(issue(tenantId, adjacentVersion, formId)).rejects.toMatchObject({ code: '23503' })
    await expect(issue(tenantId, version, adjacentForm)).rejects.toMatchObject({ code: '23503' })
    await expect(issue(tenantId, version, otherForm)).rejects.toMatchObject({ code: '23503' })
    await expect(issue(otherTenant, version, formId)).rejects.toMatchObject({ code: '23503' })
    await expect(issue(tenantId, version, formId, 'raw token')).rejects.toMatchObject({ code: '23514' })
    await expect(issue(tenantId, version, formId, 'a'.repeat(64), starts)).rejects.toMatchObject({ code: '23514' })

    const id = await issue(tenantId, version, formId)
    await expect(issue(tenantId, version, formId)).rejects.toMatchObject({ code: '23505' })
    const insertDraft = (tenant: string) => database.withTenant(tenant, tx => tx.query(`
      INSERT INTO core.respondent_drafts(session_id, tenant_id, values, current_page_id, expires_at)
      VALUES ($1,$2,$3::jsonb,'pg_1',$4)
    `, [id, tenant, { name: 'Taylor', request: 'New equipment' }, until]))
    await expect(insertDraft(otherTenant)).rejects.toMatchObject({ code: '23503' })
    await insertDraft(tenantId)
    await database.withTenant(tenantId, async tx => {
      expect(await tx.query('SELECT id, form_version_id, now_anchor, expires_at, initial_values, locked_keys FROM core.respondent_sessions WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ id, form_version_id: version, now_anchor: starts, expires_at: until, initial_values: { name: 'Taylor' }, locked_keys: ['name'] }])
      expect(await tx.query('SELECT values, current_page_id FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenantId, id]))
        .toEqual([{ values: { name: 'Taylor', request: 'New equipment' }, current_page_id: 'pg_1' }])
      await tx.query('UPDATE core.respondent_sessions SET token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, id, 'b'.repeat(64)])
    })
    await database.withTenant(otherTenant, async tx => {
      expect(await tx.query('SELECT id FROM core.respondent_sessions WHERE id = $1', [id])).toEqual([])
      expect(await tx.query('SELECT session_id FROM core.respondent_drafts WHERE session_id = $1', [id])).toEqual([])
    })
    await expect(database.withTenant(tenantId, tx => tx.query('UPDATE core.respondent_sessions SET initial_values = $3::jsonb WHERE tenant_id = $1 AND id = $2',
      [tenantId, id, {}]))).rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2',
      [tenantId, id]))).rejects.toMatchObject({ code: '42501' })
  })
})
