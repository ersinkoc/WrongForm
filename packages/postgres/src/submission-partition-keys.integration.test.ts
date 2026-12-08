import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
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


test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills historical response identities and retries safely while a credential changes', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const versionId = newId('fv')
    const first = 'sub_' + '0'.repeat(25) + '1'
    const second = 'sub_' + '0'.repeat(25) + '2'
    const track = 'b'.repeat(64)
    const created = new Date('2024-02-13T04:05:06Z')
    const content = 'Private synthetic response content'
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1, $2, $3, 1, $4::jsonb, 'fixture', '{}', 0, 'test')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await database.withPlatform('migrations', async tx => {
      await tx.query('ALTER TABLE core.submissions DISABLE TRIGGER submission_identity')
      await tx.query(`
        INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, created_at)
        VALUES ($1,$3,$4,$5,1,$6,'{}',$7), ($2,$3,$4,$5,2,$6,'{}',$7)
      `, [first, second, tenantId, formId, versionId, { answer: content }, created])
      await tx.query('ALTER TABLE core.submissions ENABLE TRIGGER submission_identity')
    })
    const signatures = () => pool.query(`
      SELECT id, tracking_token_hash AS "trackingHash" FROM core.submission_keys WHERE tenant_id = $1 ORDER BY id
    `, [tenantId])
    const directory = await mkdtemp(join(tmpdir(), 'wf-submission-key-backfill-'))
    const file = join(directory, 'connection')
    const command = (...options: string[]) => runInstallationCli(['partitions', 'backfill-submission-keys', '--database-url-file', file, ...options])
    try {
      await writeFile(file, url, { mode: 0o600 })
      await database.withPlatform('migrations', async tx => {
        await tx.query('UPDATE core.submissions SET tracking_token_hash = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, first, track])
        expect((await command('--limit', '1')).code).not.toBe(0)
      })
      expect(await signatures()).toEqual([{ id: first, trackingHash: track }])
      const started = await command('--limit', '1')
      expect(started.code, started.stderr).toBe(0)
      expect(JSON.parse(started.stdout)).toEqual({ inspected: 1, inserted: 0, next: first })
      const rest = await command('--after', first)
      expect(rest.code, rest.stderr).toBe(0)
      expect(JSON.parse(rest.stdout)).toEqual({ inspected: 1, inserted: 1, next: null })
      expect(rest.stdout).not.toContain(content)
      expect(rest.stdout).not.toContain(track)
      expect(await signatures()).toEqual([{ id: first, trackingHash: track }, { id: second, trackingHash: null }])
      expect(JSON.parse((await command()).stdout)).toEqual({ inspected: 2, inserted: 0, next: null })
      expect(await pool.query('SELECT values FROM core.submissions WHERE tenant_id = $1 ORDER BY id', [tenantId]))
        .toEqual([{ values: { answer: content } }, { values: { answer: content } }])
      await database.withPlatform('migrations', tx => tx.query("UPDATE core.submission_keys SET created_at = '2000-01-01T00:00:00Z' WHERE id = $1", [second]))
      const mismatch = await command('--after', first)
      expect(mismatch.code).not.toBe(0)
      expect(mismatch.stderr).toContain('partition.submission_key_conflict')
      expect(mismatch.stderr).not.toContain(second)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prepares private response partitions and mirrors writes without duplicating response hooks', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const versionId = newId('fv')
    const historical = newId('sub')
    const response = newId('sub')
    const rolledBack = newId('sub')
    const historicalTime = '2024-02-13T04:05:06Z'
    const movedTime = '2024-02-20T05:06:07Z'
    const privateValue = 'Private synthetic partition answer'
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    const insert = (tx: SqlExecutor, id: string, number: number, time: string) => tx.query(`
      INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta, encrypted_values, key_version, created_at)
      VALUES ($1,$2,$3,$4,$5,$6,'{}',$7,1,$8)`, [id, tenantId, formId, versionId, number, { answer: privateValue }, Buffer.alloc(32, 42), time])
    await database.withTenant(tenantId, tx => insert(tx, historical, 1, historicalTime))
    const directory = await mkdtemp(join(tmpdir(), 'wf-submission-shadow-'))
    const file = join(directory, 'connection')
    const command = (name: string, ...args: string[]) => runInstallationCli(['partitions', name, '--database-url-file', file, ...args])
    const prepare = () => command('prepare-submissions')
    const output = async (name: string, ...args: string[]) => {
      const result = await command(name, ...args)
      expect(result.code, result.stderr).toBe(0)
      expect(result.stdout + result.stderr).not.toContain(privateValue)
      return JSON.parse(result.stdout) as unknown
    }
    try {
      await writeFile(file, url, { mode: 0o600 })
      const prepared = await prepare()
      expect(prepared.code, prepared.stderr).toBe(0)
      expect(JSON.parse(prepared.stdout)).toEqual({ prepared: true, state: 'prepared' })
      expect(prepared.stdout + prepared.stderr).not.toContain(privateValue)
      expect(JSON.parse((await prepare()).stdout)).toEqual({ prepared: false, state: 'prepared' })
      expect(await pool.query('SELECT id FROM core.submissions_next')).toEqual([])
      const [indexes] = await pool.query(`
        SELECT array_agg(regexp_replace(pg_get_indexdef(indexrelid), '^.* USING ', ''))
          FILTER (WHERE indrelid = 'core.submissions'::regclass) AS source,
          array_agg(regexp_replace(pg_get_indexdef(indexrelid), '^.* USING ', ''))
          FILTER (WHERE indrelid = 'core.submissions_next'::regclass) AS shadow
        FROM pg_index WHERE NOT indisunique AND indrelid IN ('core.submissions'::regclass, 'core.submissions_next'::regclass)
      `)
      expect((indexes?.shadow as string[]).toSorted()).toEqual((indexes?.source as string[]).toSorted())
      expect(await pool.query(`SELECT count(*)::int AS count FROM pg_constraint
        WHERE conrelid = 'core.submissions_next'::regclass AND contype = 'f' AND convalidated`)).toEqual([{ count: 3 }])
      for (const table of ['submissions_next', 'submissions_next_2024_02', 'submissions_next_other']) {
        await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.' + table)))
          .rejects.toMatchObject({ code: '42501' })
      }
      await database.withTenant(tenantId, tx => insert(tx, response, 2, new Date().toISOString()))
      await expect(database.withTenant(tenantId, async tx => {
        await insert(tx, rolledBack, 3, historicalTime)
        throw new Error('Cancel the response')
      })).rejects.toThrow('Cancel the response')
      const copy = () => pool.query(`
        SELECT shadow.id, to_jsonb(shadow) = to_jsonb(active) AS equal, child.relname AS partition
        FROM core.submissions_next shadow JOIN core.submissions active USING (id, created_at)
        JOIN pg_catalog.pg_class child ON child.oid = shadow.tableoid
        WHERE active.tenant_id = $1 AND shadow.tenant_id = $1
      `, [tenantId])
      expect(await copy()).toMatchObject([{ id: response, equal: true }])
      await database.withTenant(tenantId, tx => tx.query(`UPDATE core.submissions SET values = '{"answer":"revised"}'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, response]))
      await database.withPlatform('migrations', tx => tx.query('UPDATE core.submissions SET created_at = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, response, movedTime]))
      expect(await copy()).toEqual([{ id: response, equal: true, partition: 'submissions_next_2024_02' }])
      expect(await pool.query('SELECT id FROM core.submissions_next WHERE tenant_id = $1', [tenantId])).toEqual([{ id: response }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, response]))
      expect(await pool.query('SELECT id FROM core.submissions_next WHERE tenant_id = $1', [tenantId])).toEqual([])
      const matches = { missing: '0', unexpected: '0', different: '0' }
      expect(await output('verify-submissions')).toEqual({ copyComplete: false, submissions: { ...matches, missing: '1' },
        identities: matches, defaultPartitionRows: '0', ready: false })
      await database.withPlatform('migrations', async tx => {
        await tx.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, historical])
        expect((await command('copy-submissions')).code).not.toBe(0)
      })
      expect(await copy()).toEqual([])
      expect(await output('copy-submissions', '--limit', '1')).toEqual({ copied: 1, complete: false })
      expect(await output('copy-submissions', '--limit', '1')).toEqual({ copied: 0, complete: true })
      expect(await output('copy-submissions')).toEqual({ copied: 0, complete: true })
      expect(await copy()).toEqual([{ id: historical, equal: true, partition: 'submissions_next_2024_02' }])
      expect(await output('verify-submissions')).toEqual({ copyComplete: true, submissions: matches, identities: matches, defaultPartitionRows: '0', ready: true })
      await pool.query("UPDATE core.submission_keys SET tracking_token_hash = repeat('a',64) WHERE id = $1", [historical])
      expect(await output('verify-submissions')).toMatchObject({ identities: { ...matches, different: '1' }, ready: false })
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
