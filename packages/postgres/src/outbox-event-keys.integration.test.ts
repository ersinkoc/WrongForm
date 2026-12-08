import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('tracks outbox identity in the same transaction for tenant and platform events', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const initialTime = '2024-01-02T03:04:05.000Z'
    const revisedTime = '2025-01-02T03:04:05.000Z'
    const insert = (tx: SqlExecutor, id: string, owner: string | null) => tx.query(`
      INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
      VALUES ($1, $2, 'fixture.created', 1, '{}', $3)
    `, [id, owner, initialTime])
    const keys = () => pool.query(`
      SELECT id, tenant_id AS "tenantId", occurred_at AS "occurredAt", xmin::text AS revision
      FROM core.outbox_event_keys WHERE id LIKE 'fixture-%' ORDER BY id
    `)
    await database.withTenant(tenantId, tx => insert(tx, 'fixture-tenant', tenantId))
    await database.withPlatform('migrations', tx => insert(tx, 'fixture-platform', null))
    expect(await keys()).toMatchObject([
      { id: 'fixture-platform', tenantId: null, occurredAt: new Date(initialTime) },
      { id: 'fixture-tenant', tenantId, occurredAt: new Date(initialTime) },
    ])
    await expect(database.withTenant(tenantId, tx => insert(tx, 'fixture-platform', tenantId)))
      .rejects.toMatchObject({ code: '23505' })
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.outbox_event_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.outbox_event_keys VALUES ('fixture-direct', $1, now())
    `, [tenantId]))).rejects.toMatchObject({ code: '42501' })

    const beforeDispatch = await keys()
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.outbox SET dispatched_at = now() WHERE id = 'fixture-tenant'
    `))
    expect(await keys()).toEqual(beforeDispatch)
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.outbox SET id = 'fixture-revised', tenant_id = $1, occurred_at = $2 WHERE id = 'fixture-platform'
    `, [tenantId, revisedTime]))
    expect(await keys()).toMatchObject([
      { id: 'fixture-revised', tenantId, occurredAt: new Date(revisedTime) },
      { id: 'fixture-tenant', tenantId, occurredAt: new Date(initialTime) },
    ])

    await database.withPlatform('migrations', async tx => {
      await insert(tx, 'fixture-platform', null)
      await tx.query("DELETE FROM core.outbox WHERE id = 'fixture-platform'")
    })
    expect(await keys()).toMatchObject([{ id: 'fixture-revised' }, { id: 'fixture-tenant' }])

    const beforeRollback = await keys()
    await expect(database.withTenant(tenantId, async tx => {
      await insert(tx, 'fixture-aborted', tenantId)
      throw new Error('Cancel outbox event')
    })).rejects.toThrow('Cancel outbox event')
    expect(await keys()).toEqual(beforeRollback)
    await database.withPlatform('migrations', tx => tx.query(`
      DELETE FROM core.outbox WHERE id = 'fixture-revised'
    `))
    expect(await keys()).toMatchObject([{ id: 'fixture-tenant', tenantId }])
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('backfills historical outbox identities in bounded, restartable batches', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    await database.withPlatform('migrations', async tx => {
      await tx.query('ALTER TABLE core.outbox DISABLE TRIGGER outbox_event_identity')
      await tx.query(`
        INSERT INTO core.outbox (id, tenant_id, type, version, payload)
        VALUES ('backfill-a', null, 'fixture.created', 1, '{}'), ('backfill-b', $1, 'fixture.created', 1, '{}'),
          ('backfill-c', $1, 'fixture.created', 1, '{}')
      `, [tenantId])
      await tx.query('ALTER TABLE core.outbox ENABLE TRIGGER outbox_event_identity')
      await tx.query(`
        INSERT INTO core.outbox_event_keys VALUES ('backfill-c', $1, TIMESTAMPTZ '2001-01-01T00:00:00Z')
      `, [tenantId])
    })
    const directory = await mkdtemp(join(tmpdir(), 'wf-outbox-backfill-'))
    const file = join(directory, 'connection')
    const keys = () => pool.query("SELECT id, tenant_id AS \"tenantId\" FROM core.outbox_event_keys WHERE id LIKE 'backfill-%' ORDER BY id")
    const command = (...options: string[]) => runInstallationCli(['partitions', 'backfill-outbox-keys', '--database-url-file', file, ...options])
    try {
      await writeFile(file, url, { mode: 0o600 })
      const first = await command('--limit', '1')
      expect(first.code, first.stderr).toBe(0)
      expect(JSON.parse(first.stdout)).toEqual({ inspected: 1, inserted: 1, next: 'backfill-a' })
      expect(JSON.parse((await command('--limit', '1')).stdout)).toEqual({ inspected: 1, inserted: 0, next: 'backfill-a' })
      const conflict = await command('--after', 'backfill-a')
      expect(conflict.code).not.toBe(0)
      expect(conflict.stderr).toContain('partition.outbox_key_conflict')
      expect(conflict.stderr).not.toContain('backfill-c')
      expect(await keys()).toEqual([{ id: 'backfill-a', tenantId: null }, { id: 'backfill-c', tenantId }])

      await database.withPlatform('migrations', tx => tx.query("DELETE FROM core.outbox_event_keys WHERE id = 'backfill-c'"))
      const after = await command('--after', 'backfill-a')
      expect(after.code, after.stderr).toBe(0)
      expect(JSON.parse(after.stdout)).toEqual({ inspected: 2, inserted: 2, next: null })
      expect(await keys()).toEqual([{ id: 'backfill-a', tenantId: null }, { id: 'backfill-b', tenantId }, { id: 'backfill-c', tenantId }])
      expect((await command('--limit', '501')).code).not.toBe(0)

      await database.withPlatform('migrations', async tx => {
        await tx.query("UPDATE core.outbox SET dispatched_at = now() WHERE id = 'backfill-a'")
        await tx.query("DELETE FROM core.outbox WHERE id = 'backfill-b'")
        await tx.query(`
          INSERT INTO core.outbox (id, tenant_id, type, version, payload)
          VALUES ('backfill-d', $1, 'fixture.created', 1, '{}')
        `, [tenantId])
        const busy = await command('--limit', '1')
        expect(busy.code).not.toBe(0)
      })
      const resumed = await command('--limit', '1')
      expect(resumed.code, resumed.stderr).toBe(0)
      expect(JSON.parse(resumed.stdout)).toEqual({ inspected: 1, inserted: 0, next: 'backfill-a' })
      expect(await keys()).toEqual([{ id: 'backfill-a', tenantId: null }, { id: 'backfill-c', tenantId }, { id: 'backfill-d', tenantId }])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('prepares a private outbox shadow and mirrors new events and dispatch updates atomically', { timeout: 45_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const year = '2024-02-13T04:05:06Z'
    const insert = (tx: SqlExecutor, id: string, owner: string | null, time: string) => tx.query(`
      INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
      VALUES ($1, $2, 'fixture.created', 1, '{}', $3)
    `, [id, owner, time])
    await database.withPlatform('migrations', async tx => {
      await tx.query('ALTER TABLE core.outbox DISABLE TRIGGER outbox_event_identity')
      await insert(tx, 'historical-tenant', tenantId, year)
      await tx.query('ALTER TABLE core.outbox ENABLE TRIGGER outbox_event_identity')
      await insert(tx, 'legacy-platform', null, year)
    })
    const directory = await mkdtemp(join(tmpdir(), 'wf-outbox-shadow-'))
    const file = join(directory, 'connection')
    const command = (...options: string[]) => runInstallationCli(['partitions', ...options, '--database-url-file', file])
    const prepare = () => command('prepare-outbox')
    const copy = (...options: string[]) => command('copy-outbox', ...options)
    const verify = () => command('verify-outbox')
    const next = () => pool.query(`
      SELECT o.id, o.tenant_id AS "tenantId", o.dispatched_at IS NOT NULL AS dispatched, c.relname AS partition
      FROM core.outbox_next o JOIN pg_catalog.pg_class c ON c.oid = o.tableoid ORDER BY o.id
    `)
    try {
      await writeFile(file, url, { mode: 0o600 })
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.outbox IN ROW EXCLUSIVE MODE')
        expect((await prepare()).code).not.toBe(0)
      })
      expect(await pool.query("SELECT pg_catalog.to_regclass('core.outbox_next')::text AS shadow")).toEqual([{ shadow: null }])
      expect((await copy()).code).not.toBe(0)
      const created = await prepare()
      expect(created.code, created.stderr).toBe(0)
      expect(JSON.parse(created.stdout)).toEqual({ prepared: true, state: 'prepared' })
      expect(JSON.parse((await prepare()).stdout)).toEqual({ prepared: false, state: 'prepared' })
      expect(await next()).toEqual([])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.outbox_next')))
        .rejects.toMatchObject({ code: '42501' })
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.outbox_next_2024_02')))
        .rejects.toMatchObject({ code: '42501' })

      await database.withPlatform('migrations', tx => insert(tx, 'live-platform', null, year))
      await database.withTenant(tenantId, tx => insert(tx, 'live-tenant', tenantId, year))
      await database.withTenant(tenantId, tx => insert(tx, 'outlier-tenant', tenantId, '2010-01-02T03:04:05Z'))
      await expect(database.withTenant(tenantId, async tx => {
        await insert(tx, 'aborted', tenantId, year)
        throw new Error('Cancel outbox event')
      })).rejects.toThrow('Cancel outbox event')
      await database.withPlatform('migrations', tx => tx.query(`
        UPDATE core.outbox SET dispatched_at = now() WHERE id IN ('legacy-platform', 'live-platform')
      `))
      const [legacy, platform, tenant, outlier] = await next()
      expect([legacy, platform, tenant, outlier]).toEqual([
        { id: 'legacy-platform', tenantId: null, dispatched: true, partition: 'outbox_next_2024_02' },
        { id: 'live-platform', tenantId: null, dispatched: true, partition: 'outbox_next_2024_02' },
        { id: 'live-tenant', tenantId, dispatched: false, partition: 'outbox_next_2024_02' },
        { id: 'outlier-tenant', tenantId, dispatched: false, partition: 'outbox_next_other' },
      ])
      await database.withPlatform('migrations', tx => tx.query(`
        UPDATE core.outbox SET id = 'changed', occurred_at = $1 WHERE id = 'live-platform'
      `, ['2024-02-15T00:00:00Z']))
      await database.withPlatform('migrations', tx => tx.query("DELETE FROM core.outbox WHERE id IN ('changed','outlier-tenant')"))
      expect(await next()).toEqual([legacy, tenant])
      const readReport = async () => {
        const result = await verify()
        expect(result.code, result.stderr).toBe(0)
        return JSON.parse(result.stdout)
      }
      const empty = { missing: '0', unexpected: '0', different: '0' }
      expect(await readReport()).toEqual({ copyComplete: false, events: { ...empty, missing: '1' },
        identities: { ...empty, missing: '1' }, defaultPartitionRows: '0', ready: false })
      expect((await copy('--limit', '501')).code).not.toBe(0)
      const first = await copy('--limit', '1')
      expect(first.code, first.stderr).toBe(0)
      expect(JSON.parse(first.stdout)).toEqual({ copied: 1, complete: false })
      expect(await pool.query('SELECT last_event_id AS cursor FROM core.outbox_partition_state WHERE singleton'))
        .toEqual([{ cursor: 'historical-tenant' }])
      expect(await pool.query("SELECT tenant_id AS owner FROM core.outbox_event_keys WHERE id = 'historical-tenant'"))
        .toEqual([{ owner: tenantId }])
      const rest = await copy()
      expect(rest.code, rest.stderr).toBe(0)
      expect(JSON.parse(rest.stdout)).toEqual({ copied: 2, complete: true })
      expect(JSON.parse((await copy()).stdout)).toEqual({ copied: 0, complete: true })
      const ready = { copyComplete: true, events: empty, identities: empty, defaultPartitionRows: '0', ready: true }
      expect(await readReport()).toEqual(ready)
      await database.withPlatform('migrations', tx => insert(tx, 'outlier-platform', null, '2010-01-02T03:04:05Z'))
      expect(await readReport()).toEqual({ ...ready, defaultPartitionRows: '1', ready: false })
      const privatePayload = 'Synthetic payload excluded from reports'
      await database.withPlatform('migrations', tx => tx.query(`
        UPDATE core.outbox_next SET payload = $1 WHERE id = 'legacy-platform'
      `, [{ fixture: privatePayload }]))
      const drift = await verify()
      expect(JSON.parse(drift.stdout)).toEqual({ ...ready, events: { ...empty, different: '1' }, defaultPartitionRows: '1', ready: false })
      expect(drift.stdout).not.toContain(privatePayload)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
