import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('tracks only response identity and link fingerprints in the same transaction', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const versionId = newId('fv')
    const submission = newId('sub')
    const abandoned = newId('sub')
    const createdAt = '2024-02-13T04:05:06Z'
    const revisedTime = '2025-03-14T05:06:07Z'
    const edit = 'a'.repeat(64)
    const tracking = 'b'.repeat(64)
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1, $2, $3, 1, $4::jsonb, 'fixture', '{}', 0, 'test')
    `, [versionId, tenantId, formId, emptySchema('en')])
    const insert = (tx: SqlExecutor, id: string, number: number) => tx.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, created_at)
      VALUES ($1,$2,$3,$4,$5,'{}','{}',$6)
    `, [id, tenantId, formId, versionId, number, createdAt])
    const keys = () => pool.query(`
      SELECT id, tenant_id AS "tenantId", form_id AS "formId", number::int, created_at AS "createdAt",
        edit_token_hash AS "editHash", tracking_token_hash AS "trackingHash", xmin::text AS revision
      FROM core.submission_keys WHERE tenant_id = $1 ORDER BY id
    `, [tenantId])
    await database.withTenant(tenantId, tx => insert(tx, submission, 1))
    await expect(database.withTenant(tenantId, async tx => {
      await insert(tx, abandoned, 2)
      throw new Error('Cancel the response')
    })).rejects.toThrow('Cancel the response')
    expect(await keys()).toMatchObject([{ id: submission, tenantId, formId, number: 1, createdAt: new Date(createdAt), editHash: null, trackingHash: null }])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submission_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query('DELETE FROM core.submission_keys WHERE id = $1', [submission])))
      .rejects.toMatchObject({ code: '42501' })
    await pool.query(`
      CREATE TABLE core.submission_key_fixture (
        tenant_id text NOT NULL, submission_id text NOT NULL,
        FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submission_keys (tenant_id, id)
      )
    `)
    await pool.query('INSERT INTO core.submission_key_fixture VALUES ($1, $2)', [tenantId, submission])
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.submissions SET edit_token_hash = $3, edit_token_expires_at = '2027-01-01T00:00:00Z',
        tracking_token_hash = $4, created_at = $5, number = 3 WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submission, edit, tracking, revisedTime]))
    const registered = await keys()
    expect(registered).toMatchObject([{ id: submission, tenantId, formId, number: 3, createdAt: new Date(revisedTime), editHash: edit, trackingHash: tracking }])
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.submissions SET values = '{"answer":"Private fixture"}', status = 'done' WHERE tenant_id = $1 AND id = $2
    `, [tenantId, submission]))
    expect(await keys()).toEqual(registered)
    const check = (number: number, editHash: string | null, trackHash: string | null) => pool.query(`
      INSERT INTO core.submission_keys (id, tenant_id, form_id, number, created_at, edit_token_hash, tracking_token_hash)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
    `, [newId('sub'), tenantId, formId, number, createdAt, editHash, trackHash])
    await expect(check(3, null, null)).rejects.toMatchObject({ code: '23505', constraint_name: 'submission_keys_form_id_number_key' })
    await expect(check(4, edit, null)).rejects.toMatchObject({ code: '23505', constraint_name: 'submission_keys_edit_token_hash_key' })
    await expect(check(4, null, tracking)).rejects.toMatchObject({ code: '23505', constraint_name: 'submission_keys_tracking_token_hash_key' })
    await pool.query('DELETE FROM core.submission_key_fixture WHERE tenant_id = $1 AND submission_id = $2', [tenantId, submission])
    await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submission]))
    expect(await keys()).toEqual([])
  })
})
