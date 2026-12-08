import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('validates incoming references without removing legacy constraints', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const versionId = newId('fv')
    const submission = newId('sub')
    const insightResponse = newId('sub')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    await database.withTenant(tenantId, async tx => {
      await tx.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
        VALUES ($1,$3,$4,$5,1,'{}','{}'),($2,$3,$4,$5,2,'{}','{}')`, [submission, insightResponse, tenantId, formId, versionId])
      await tx.query(`INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
        VALUES ($1,$2,$3,'fixture','{}')`, [newId('evt'), tenantId, submission])
      await tx.query(`INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id)
        VALUES ('fixture',$1,$2,'summary','{}','fixture','fixture')`, [tenantId, insightResponse])
    })
    const directory = await mkdtemp(join(tmpdir(), 'wf-submission-references-'))
    const file = join(directory, 'connection')
    const command = (name: string, ...args: string[]) => runInstallationCli(['partitions', name, '--database-url-file', file, ...args])
    const ok = async (name: string, ...args: string[]) => {
      const result = await command(name, ...args)
      expect(result.code, result.stderr).toBe(0)
      return JSON.parse(result.stdout) as unknown
    }
    const targets = async (relation: string) => pool.query(`
      SELECT t.relname AS name, c.convalidated AS validated, c.confdeltype AS "deleteAction"
      FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      WHERE c.confrelid = $1::regclass AND c.contype = 'f' AND c.conparentid = 0 ORDER BY name
    `, [relation])
    try {
      await writeFile(file, url, { mode: 0o600 })
      await ok('prepare-submission-events')
      await ok('copy-submission-events')
      await ok('validate-submission-event-reference')
      await ok('cutover-submission-events')
      await ok('prepare-submissions')
      expect(await ok('copy-submissions', '--limit', '1')).toEqual({ copied: 1, complete: false })
      expect(await ok('copy-submissions', '--limit', '1', '--all')).toEqual({ copied: 1, complete: true })
      expect(await ok('copy-submissions', '--limit', '1', '--all')).toEqual({ copied: 0, complete: true })
      const previous = await targets('core.submissions')
      expect(previous.map(row => row.name)).toEqual([
        'documents', 'gdpr_erase_targets', 'submission_correction_requests', 'submission_events',
        'submission_events_next_other', 'submission_events_previous', 'submission_insights',
      ])
      expect(await ok('validate-submission-references')).toEqual({ validated: 7, ready: true })
      expect(await ok('validate-submission-references')).toEqual({ validated: 7, ready: true })
      expect(await targets('core.submission_keys')).toEqual(previous)
      expect(await targets('core.submissions')).toEqual(previous)
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submission_keys')))
        .rejects.toMatchObject({ code: '42501' })
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, insightResponse]))
      expect(await pool.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
      await pool.query(`CREATE TABLE core.fixture_unmanaged_reference (
        tenant_id text, submission_id text, FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id)
      )`)
      const unknown = await command('validate-submission-references')
      expect(unknown.code).not.toBe(0)
      expect(unknown.stderr).toContain('partition.submission_reference_layout')
      expect(await targets('core.submission_keys')).toEqual(previous)
      const active = () => pool.query("SELECT relkind FROM pg_class WHERE oid = 'core.submissions'::regclass")
      expect((await command('cutover-submissions')).code).not.toBe(0)
      expect(await active()).toEqual([{ relkind: 'r' }])
      await pool.query('DROP TABLE core.fixture_unmanaged_reference')
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.submissions IN ROW EXCLUSIVE MODE')
        const busy = await command('cutover-submissions')
        expect(busy.code).not.toBe(0)
        expect(busy.stderr).toContain('partition.submission_cutover_busy')
      })
      expect(await active()).toEqual([{ relkind: 'r' }])
      expect(await ok('cutover-submissions')).toEqual({ switched: true })
      expect(await active()).toEqual([{ relkind: 'p' }])
      expect(await ok('cutover-submissions')).toEqual({ switched: false })
      expect(await targets('core.submissions')).toEqual([])
      expect(await targets('core.submission_keys')).toEqual(previous)
      await database.withTenant(tenantId, async tx => {
        await tx.query(`UPDATE core.submissions SET values = '{"answer":"updated"}' WHERE tenant_id = $1 AND id = $2`, [tenantId, submission])
        await tx.query(`INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id)
          VALUES ('current',$1,$2,'summary','{}','fixture','fixture')`, [tenantId, submission])
      })
      expect(await pool.query('SELECT revision::int, content_revision::int FROM core.submissions WHERE id = $1', [submission]))
        .toEqual([{ revision: 2, content_revision: 2 }])
      const movedAt = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 15))
      await database.withPlatform('migrations', tx => tx.query(`UPDATE core.submissions SET created_at = $3, anonymized_at = clock_timestamp()
        WHERE tenant_id = $1 AND id = $2`, [tenantId, submission, movedAt]))
      expect(await pool.query('SELECT created_at FROM core.submission_keys WHERE id = $1', [submission])).toEqual([{ created_at: movedAt }])
      expect(await pool.query('SELECT submission_id FROM core.submission_events WHERE tenant_id = $1', [tenantId])).toEqual([{ submission_id: submission }])
      expect(await pool.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1', [tenantId])).toEqual([])
      expect(await pool.query(`
        SELECT to_jsonb(active) = to_jsonb(older) AS equal
        FROM core.submissions active JOIN core.submissions_previous older USING (id) WHERE active.id = $1
      `, [submission])).toEqual([{ equal: true }])
      expect(await pool.query(`SELECT has_column_privilege('wrongform_app', 'core.submissions_previous', 'values', 'UPDATE') AS writable`))
        .toEqual([{ writable: false }])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submissions_previous')))
        .rejects.toMatchObject({ code: '42501' })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
