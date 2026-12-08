import { runCoreMigrations } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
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
