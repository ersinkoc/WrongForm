import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventConsumers, newId, OutboxDispatcher, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('switches the outbox atomically and dispatches pending platform and organization events once', { timeout: 60_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const tenantEvent = newId('evt')
    const platformEvent = newId('evt')
    const historicalTime = '2026-03-16T12:15:00Z'
    const insert = (tx: SqlExecutor, id: string, owner: string | null, time = historicalTime) => tx.query(`
      INSERT INTO core.outbox (id, tenant_id, type, version, payload, occurred_at)
      VALUES ($1, $2, 'fixture.created', 1, $3::jsonb, $4)
    `, [id, owner, {
      id, tenantId: owner, type: 'fixture.created', version: 1, occurredAt: time,
      actor: { type: 'system', id: null }, subject: { type: 'fixture', id }, data: {}, correlationId: id,
    }, time])
    await database.withPlatform('outbox', tx => insert(tx, platformEvent, null, '2026-04-02T00:00:00Z'))
    await database.withTenant(tenantId, tx => insert(tx, tenantEvent, tenantId))
    const directory = await mkdtemp(join(tmpdir(), 'wf-outbox-cutover-'))
    const file = join(directory, 'connection')
    const command = (...options: string[]) => runInstallationCli(['partitions', ...options, '--database-url-file', file])
    const cutover = () => command('cutover-outbox')
    const previous = () => pool.query("SELECT pg_catalog.to_regclass('core.outbox_previous')::text AS previous")
    try {
      await writeFile(file, url, { mode: 0o600 })
      expect((await cutover()).code).not.toBe(0)
      for (const step of ['prepare-outbox', 'copy-outbox']) {
        const result = await command(step)
        expect(result.code, result.stderr).toBe(0)
      }
      await database.withPlatform('migrations', tx => tx.query('UPDATE core.outbox_next SET dispatched_at = now() WHERE id = $1', [tenantEvent]))
      expect((await cutover()).code).not.toBe(0)
      expect(await previous()).toEqual([{ previous: null }])
      await database.withPlatform('migrations', tx => tx.query('UPDATE core.outbox SET dispatched_at = NULL WHERE id = $1', [tenantEvent]))
      await database.withPlatform('migrations', async tx => {
        await tx.query('LOCK TABLE ONLY core.outbox IN ROW EXCLUSIVE MODE')
        expect((await cutover()).code).not.toBe(0)
      })
      expect(await previous()).toEqual([{ previous: null }])
      const switched = await cutover()
      expect(switched.code, switched.stderr).toBe(0)
      expect(JSON.parse(switched.stdout)).toEqual({ switched: true })
      const repeated = await cutover()
      expect(repeated.code, repeated.stderr).toBe(0)
      expect(JSON.parse(repeated.stdout)).toEqual({ switched: false })
      expect(await pool.query("SELECT relkind FROM pg_catalog.pg_class WHERE oid = 'core.outbox'::regclass"))
        .toEqual([{ relkind: 'p' }])
      await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.outbox_previous')))
        .rejects.toMatchObject({ code: '42501' })
      expect(await database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.outbox'))).toEqual([{ id: tenantEvent }])
      await expect(database.withTenant(tenantId, tx => insert(tx, tenantEvent, tenantId, '2026-04-02T00:00:00Z')))
        .rejects.toMatchObject({ code: '23505', constraint_name: 'outbox_event_keys_pkey' })

      const consumers = new EventConsumers()
      consumers.registerCore('fixture.created', 'capture', async () => {})
      const enqueueBatch = vi.fn(async () => {})
      const dispatcher = new OutboxDispatcher(database, consumers, { enqueueBatch })
      expect(await dispatcher.runOnce()).toBe(2)
      expect(await dispatcher.runOnce()).toBe(0)
      expect(enqueueBatch).toHaveBeenCalledOnce()
      expect(enqueueBatch).toHaveBeenCalledWith('evt.core.capture', expect.arrayContaining([
        expect.objectContaining({ event: expect.objectContaining({ id: tenantEvent, tenantId }) }),
        expect.objectContaining({ event: expect.objectContaining({ id: platformEvent, tenantId: null }) }),
      ]), expect.anything())
      const newEvent = newId('evt')
      await database.withTenant(tenantId, tx => insert(tx, newEvent, tenantId))
      expect(await pool.query(`
        SELECT a.id, a.dispatched_at IS NOT NULL AS dispatched, a.dispatched_at IS NOT DISTINCT FROM b.dispatched_at AS matched
        FROM core.outbox a JOIN core.outbox_previous b USING (id) ORDER BY a.id
      `)).toEqual([platformEvent, tenantEvent, newEvent].sort().map(id => ({ id, dispatched: id !== newEvent, matched: true })))
      const changedTime = '2026-04-04T00:00:00Z'
      await database.withPlatform('migrations', tx => tx.query('UPDATE core.outbox SET occurred_at = $2 WHERE id = $1', [newEvent, changedTime]))
      expect(await pool.query('SELECT occurred_at AS "occurredAt" FROM core.outbox_previous WHERE id = $1', [newEvent]))
        .toEqual([{ occurredAt: new Date(changedTime) }])
      expect(await pool.query('SELECT occurred_at AS "occurredAt" FROM core.outbox_event_keys WHERE id = $1', [newEvent]))
        .toEqual([{ occurredAt: new Date(changedTime) }])
      await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.outbox WHERE id = $1', [newEvent]))
      expect(await pool.query('SELECT id FROM core.outbox_previous WHERE id = $1', [newEvent])).toEqual([])
      expect(await pool.query('SELECT id FROM core.outbox_event_keys WHERE id = $1', [newEvent])).toEqual([])
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})
