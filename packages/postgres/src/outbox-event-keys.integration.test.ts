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
