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
    const command = (name: string) => runInstallationCli(['partitions', name, '--database-url-file', file])
    const ok = async (name: string) => {
      const result = await command(name)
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
      await ok('copy-submissions')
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
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
