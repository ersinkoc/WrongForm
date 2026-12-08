import { newId, runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps one original webhook identity and separate replays independent of delivery state', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 219))
    const webhook = newId('whk')
    const event = newId('evt')
    const initial = newId('dlv')
    const replay = newId('dlv')
    const abandoned = newId('dlv')
    const createdAt = '2024-02-13T04:05:06Z'
    const replayedAt = '2025-03-14T05:06:07Z'
    await database.withTenant(tenantId, tx => tx.query(`
      INSERT INTO core.webhooks (id, tenant_id, name, url, events)
      VALUES ($1,$2,'Fixture','https://fixture.example.test',ARRAY['fixture.created'])
    `, [webhook, tenantId]))
    const insert = (tx: SqlExecutor, id: string, time: string, from?: string) => tx.query(`
      INSERT INTO core.webhook_deliveries (id, tenant_id, webhook_id, event_id, event_type, target_hash, payload, created_at, replay_of)
      VALUES ($1,$2,$3,$4,'fixture.created',$5,'{}',$6,$7)
    `, [id, tenantId, webhook, event, 'a'.repeat(64), time, from ?? null])
    await database.withTenant(tenantId, tx => insert(tx, initial, createdAt))
    await database.withTenant(tenantId, tx => insert(tx, replay, replayedAt, initial))
    await expect(database.withTenant(tenantId, async tx => {
      await insert(tx, abandoned, replayedAt, initial)
      throw new Error('Cancel the delivery')
    })).rejects.toThrow('Cancel the delivery')
    const key = (id: string) => pool.query(`
      SELECT id, tenant_id AS "tenantId", webhook_id AS "webhookId", event_id AS "eventId",
        created_at AS "createdAt", replay_of AS "replayOf", xmin::text AS revision
      FROM core.webhook_delivery_keys WHERE tenant_id = $1 AND id = $2
    `, [tenantId, id])
    const originalKey = await key(initial)
    expect(originalKey).toMatchObject([{ id: initial, tenantId, webhookId: webhook, eventId: event, createdAt: new Date(createdAt), replayOf: null }])
    expect(await key(replay)).toMatchObject([{ id: replay, tenantId, webhookId: webhook, eventId: event, createdAt: new Date(replayedAt), replayOf: initial }])
    expect(await key(abandoned)).toEqual([])
    await expect(database.withTenant(tenantId, tx => tx.query('SELECT id FROM core.webhook_delivery_keys')))
      .rejects.toMatchObject({ code: '42501' })
    await expect(pool.query(`
      INSERT INTO core.webhook_delivery_keys (id, tenant_id, webhook_id, event_id, created_at)
      VALUES ($1,$2,$3,$4,$5)
    `, [newId('dlv'), tenantId, webhook, event, replayedAt])).rejects.toMatchObject({ code: '23505', constraint_name: 'webhook_delivery_keys_initial_event_idx' })
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.webhook_deliveries SET attempt_count = 1, status = 'succeeded', next_attempt_at = NULL
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, initial]))
    expect(await key(initial)).toEqual(originalKey)
    await database.withPlatform('migrations', tx => tx.query(`
      UPDATE core.webhook_deliveries SET created_at = $3 WHERE tenant_id = $1 AND id = $2
    `, [tenantId, replay, createdAt]))
    expect(await key(replay)).toMatchObject([{ id: replay, createdAt: new Date(createdAt), replayOf: initial }])
    await database.withPlatform('migrations', tx => tx.query('DELETE FROM core.webhook_deliveries WHERE tenant_id = $1 AND id = $2', [tenantId, replay]))
    expect(await key(replay)).toEqual([])
    expect(await key(initial)).toEqual(originalKey)
  })
})
