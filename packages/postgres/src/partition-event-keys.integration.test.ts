import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills event identities and mirrors live writes to a private partitioned copy', { timeout: 60_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const versionId = newId('fv')
    const submissionId = newId('sub')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{}',0,'test')`, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, values, meta)
      VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
    const create = (tx: SqlExecutor, id: string) => tx.query(`
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
      VALUES ($1,$2,$3,'fixture.created','{"type":"system","id":null}')
    `, [id, tenantId, submissionId])
    const legacy = newId('evt')
    const live = newId('evt')
    const aborted = newId('evt')
    await database.withPlatform('migrations', async tx => {
      await tx.query('ALTER TABLE core.submission_events DISABLE TRIGGER submission_event_identity')
      await create(tx, legacy)
      await tx.query('ALTER TABLE core.submission_events ENABLE TRIGGER submission_event_identity')
    })
    await database.withTenant(tenantId, tx => create(tx, live))
    await expect(database.withTenant(tenantId, async tx => {
      await create(tx, aborted)
      throw new Error('Cancel the event')
    })).rejects.toThrow('Cancel the event')
    const keys = () => pool.query('SELECT id FROM core.submission_event_keys WHERE tenant_id = $1 ORDER BY id', [tenantId])
    expect(await keys()).toEqual([{ id: live }])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submission_event_keys WHERE tenant_id = $1', [tenantId])))
      .rejects.toMatchObject({ code: '42501' })
    const directory = await mkdtemp(join(tmpdir(), 'wf-partition-event-keys-'))
    try {
      const file = join(directory, 'connection')
      await writeFile(file, url, { mode: 0o600 })
      const command = (...options: string[]) => runInstallationCli(['partitions', 'backfill-event-keys', '--database-url-file', file, ...options])
      const [first, second] = [legacy, live].sort()
      const result = await command('--limit', '1')
      expect(result.code, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout)).toEqual({ inspected: 1, inserted: first === legacy ? 1 : 0, next: first })
      const continued = await command('--after', first ?? expect.unreachable('Expected fixture event ID'))
      expect(continued.code, continued.stderr).toBe(0)
      expect(JSON.parse(continued.stdout)).toEqual({ inspected: 1, inserted: second === legacy ? 1 : 0, next: null })
      const repeated = await command()
      expect(JSON.parse(repeated.stdout)).toEqual({ inspected: 2, inserted: 0, next: null })
      const location = await pool.query(`
        SELECT e.id FROM core.submission_events e JOIN core.submission_event_keys k
          ON k.tenant_id = e.tenant_id AND k.id = e.id AND k.created_at = e.created_at
        WHERE e.tenant_id = $1 ORDER BY e.id
      `, [tenantId])
      expect(location).toEqual([{ id: first }, { id: second }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submission_events WHERE tenant_id = $1 AND id = $2', [tenantId, live]))
      expect(await keys()).toEqual([{ id: legacy }])
      const copy = (...options: string[]) => runInstallationCli(['partitions', 'copy-submission-events', '--database-url-file', file, ...options])
      const verify = () => runInstallationCli(['partitions', 'verify-submission-events', '--database-url-file', file])
      const reference = () => runInstallationCli(['partitions', 'validate-submission-event-reference', '--database-url-file', file])
      const cutover = () => runInstallationCli(['partitions', 'cutover-submission-events', '--database-url-file', file])
      expect((await copy()).code).not.toBe(0)
      const oldId = newId('evt')
      await database.withPlatform('migrations', async tx => {
        await tx.query('ALTER TABLE core.submission_events DISABLE TRIGGER submission_event_identity')
        await create(tx, oldId)
        await tx.query('ALTER TABLE core.submission_events ENABLE TRIGGER submission_event_identity')
      })
      const prepare = () => runInstallationCli(['partitions', 'prepare-submission-events', '--database-url-file', file])
      const prepared = await prepare()
      expect(prepared.code, prepared.stderr).toBe(0)
      expect(JSON.parse(prepared.stdout)).toEqual({ prepared: true, state: 'prepared' })
      const unchanged = await prepare()
      expect(unchanged.code, unchanged.stderr).toBe(0)
      expect(JSON.parse(unchanged.stdout)).toEqual({ prepared: false, state: 'prepared' })
      const shadow = () => pool.query('SELECT id, data FROM core.submission_events_next WHERE tenant_id = $1 ORDER BY id', [tenantId])
      expect(await shadow()).toEqual([])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submission_events_next WHERE tenant_id = $1', [tenantId])))
        .rejects.toMatchObject({ code: '42501' })
      await database.withTenant(tenantId, tx => create(tx, live))
      expect(await shadow()).toEqual([{ id: live, data: {} }])
      await expect(database.withTenant(tenantId, async tx => {
        await create(tx, aborted)
        throw new Error('Cancel the mirrored event')
      })).rejects.toThrow('Cancel the mirrored event')
      expect(await shadow()).toEqual([{ id: live, data: {} }])
      await database.withPlatform('migrations', tx => tx.query(
        'UPDATE core.submission_events SET data = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenantId, live, { detail: 'Updated' }]))
      expect(await shadow()).toEqual([{ id: live, data: { detail: 'Updated' } }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submission_events WHERE tenant_id = $1 AND id = $2', [tenantId, live]))
      expect(await shadow()).toEqual([])
      expect(await pool.query('SELECT id FROM core.submission_events WHERE tenant_id = $1', [tenantId])).toEqual([legacy, oldId].sort().map(id => ({ id })))
      const historical = newId('evt')
      await database.withTenant(tenantId, tx => tx.query(`
        INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, created_at)
        VALUES ($1,$2,$3,'fixture.historical','{}',TIMESTAMPTZ '2001-01-01 00:00:00Z')
      `, [historical, tenantId, submissionId]))
      expect(await pool.query(`SELECT c.relname AS partition FROM core.submission_events_next e JOIN pg_class c ON c.oid = e.tableoid
        WHERE e.tenant_id = $1 AND e.id = $2`, [tenantId, historical])).toEqual([{ partition: 'submission_events_next_other' }])
      const progress = () => pool.query(`SELECT last_event_id AS cursor, copy_complete AS complete
        FROM core.submission_event_partition_state WHERE singleton`)
      expect((await copy('--limit', '501')).code).not.toBe(0)
      const eventIds = [legacy, oldId, historical].sort()
      const firstPending = eventIds[0] ?? expect.unreachable('Expected the first event')
      await database.withPlatform('migrations', async tx => {
        await tx.query('SELECT id FROM core.submission_events WHERE id = $1 FOR UPDATE', [firstPending])
        expect((await copy('--limit', '1')).code).not.toBe(0)
      })
      expect(await progress()).toEqual([{ cursor: null, complete: false }])
      expect(await shadow()).toEqual([{ id: historical, data: {} }])
      const beforeCopyKeys = await keys()
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.submission_events_next IN SHARE MODE')
        expect((await copy()).code).not.toBe(0)
      })
      expect(await keys()).toEqual(beforeCopyKeys)
      expect(await progress()).toEqual([{ cursor: null, complete: false }])
      const firstBatch = await copy('--limit', '1')
      expect(firstBatch.code, firstBatch.stderr).toBe(0)
      expect(JSON.parse(firstBatch.stdout)).toEqual({ copied: 1, complete: false })
      expect(await progress()).toEqual([{ cursor: firstPending, complete: false }])
      const incomplete = await verify()
      expect(incomplete.code, incomplete.stderr).toBe(0)
      expect(JSON.parse(incomplete.stdout)).toMatchObject({ copyComplete: false, ready: false })
      expect((await reference()).code).not.toBe(0)
      await database.withPlatform('migrations', tx => tx.query(
        'UPDATE core.submission_events SET data = $3::jsonb WHERE tenant_id = $1 AND id = $2', [tenantId, firstPending, { detail: 'Updated between batches' }]))
      const rest = await copy()
      expect(rest.code, rest.stderr).toBe(0)
      expect(JSON.parse(rest.stdout)).toEqual({ copied: 2, complete: true })
      expect(await keys()).toEqual(eventIds.map(id => ({ id })))
      expect(await shadow()).toEqual(eventIds.map(id => ({ id, data: id === firstPending ? { detail: 'Updated between batches' } : {} })))
      expect(await progress()).toEqual([{ cursor: eventIds.at(-1), complete: true }])
      const finished = await copy()
      expect(finished.code, finished.stderr).toBe(0)
      expect(JSON.parse(finished.stdout)).toEqual({ copied: 0, complete: true })
      const empty = { missing: '0', unexpected: '0', different: '0' }
      const pending = await verify()
      expect(pending.code, pending.stderr).toBe(0)
      expect(JSON.parse(pending.stdout)).toEqual({ copyComplete: true, events: empty, identities: empty, defaultPartitionRows: '1', ready: false })
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submission_events WHERE tenant_id = $1 AND id = $2', [tenantId, historical]))
      const ready = { copyComplete: true, events: empty, identities: empty, defaultPartitionRows: '0', ready: true }
      await database.withPlatform('migrations', async tx => {
        await tx.query('UPDATE core.submission_events SET data = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, legacy, { detail: 'Concurrent writer' }])
        const result = await verify()
        expect(result.code, result.stderr).toBe(0)
        expect(JSON.parse(result.stdout)).toEqual(ready)
      })
      const foreign = newId('tnt')
      await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'other-event-reference','Other','realtime-test','active')`, [foreign])
      const orphan = newId('evt')
      const orphanWrite = () => database.withPlatform('migrations', tx => tx.query(`
        INSERT INTO core.submission_events_next (id, tenant_id, submission_id, type, actor)
        VALUES ($1,$2,$3,'fixture.foreign','{}')`, [orphan, foreign, submissionId]))
      const referenceState = () => pool.query(`SELECT convalidated AS validated FROM pg_catalog.pg_constraint
        WHERE conrelid = 'core.submission_events_next'::regclass AND conname = 'submission_events_next_submission_fkey'`)
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.submissions IN ROW EXCLUSIVE MODE')
        expect((await reference()).code).not.toBe(0)
      })
      expect(await referenceState()).toEqual([])
      await orphanWrite()
      expect((await reference()).code).not.toBe(0)
      expect(await referenceState()).toEqual([{ validated: false }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submission_events_next WHERE tenant_id = $1 AND id = $2', [foreign, orphan]))
      const verified = await reference()
      expect(verified.code, verified.stderr).toBe(0)
      expect(JSON.parse(verified.stdout)).toEqual({ added: false, validated: true })
      expect(await referenceState()).toEqual([{ validated: true }])
      await expect(orphanWrite()).rejects.toMatchObject({ code: '23503' })
      const repeatedReference = await reference()
      expect(repeatedReference.code, repeatedReference.stderr).toBe(0)
      expect(JSON.parse(repeatedReference.stdout)).toEqual({ added: false, validated: true })
      const discrepancy = 'Private synthetic discrepancy'
      await database.withPlatform('migrations', tx => tx.query(
        'UPDATE core.submission_events_next SET data = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, legacy, { detail: discrepancy }]))
      const drift = await verify()
      expect(drift.code, drift.stderr).toBe(0)
      expect(JSON.parse(drift.stdout)).toEqual({ ...ready, events: { ...empty, different: '1' }, ready: false })
      expect(drift.stdout).not.toContain(discrepancy)
      expect((await cutover()).code).not.toBe(0)
      await database.withPlatform('migrations', tx => tx.query(
        'UPDATE core.submission_events SET data = data WHERE tenant_id = $1 AND id = $2', [tenantId, legacy]))
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.submission_events IN ROW EXCLUSIVE MODE')
        expect((await cutover()).code).not.toBe(0)
      })
      expect(await pool.query("SELECT to_regclass('core.submission_events_previous')::text AS previous")).toEqual([{ previous: null }])
      const switched = await cutover()
      expect(switched.code, switched.stderr).toBe(0)
      expect(JSON.parse(switched.stdout)).toEqual({ switched: true })
      const again = await cutover()
      expect(again.code, again.stderr).toBe(0)
      expect(JSON.parse(again.stdout)).toEqual({ switched: false })
      const active = () => pool.query('SELECT id, data FROM core.submission_events WHERE tenant_id = $1 ORDER BY id', [tenantId])
      const previous = () => pool.query('SELECT id, data FROM core.submission_events_previous WHERE tenant_id = $1 ORDER BY id', [tenantId])
      expect(await active()).toEqual(await previous())
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.submission_events_previous WHERE tenant_id = $1', [tenantId])))
        .rejects.toMatchObject({ code: '42501' })
      expect(await database.withTenant(foreign, tx => tx.query('SELECT id FROM core.submission_events'))).toEqual([])
      await expect(database.withTenant(tenantId, tx => create(tx, legacy))).rejects.toMatchObject({ code: '23505' })
      await database.withTenant(tenantId, tx => create(tx, live))
      expect(await keys()).toEqual([legacy, oldId, live].sort().map(id => ({ id })))
      await database.withPlatform('migrations', tx => tx.query(
        'UPDATE core.submission_events SET data = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, live, { detail: 'After cutover' }]))
      expect(await previous()).toEqual(await active())
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.submission_events WHERE tenant_id = $1 AND id = $2', [tenantId, live]))
      expect(await active()).toEqual(await previous())
      expect(await keys()).toEqual([legacy, oldId].sort().map(id => ({ id })))



    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
