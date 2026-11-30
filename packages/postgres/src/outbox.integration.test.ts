import { EventCatalog, Outbox, newId } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createOutboxTables, withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers a notice only for a committed outbox write', async () => {
  await withTestDatabase(async ({ pool, connection }) => {
    await createOutboxTables(pool)
    await pool.query('CREATE TABLE core.fixture (id text PRIMARY KEY)')
    const catalog = new EventCatalog()
    const outbox = new Outbox({
      withTenant(_tenantId, run) { return pool.transaction(run) },
      withPlatform(_operation, run) { return pool.transaction(run) },
      close: () => pool.close(),
    }, catalog)
    const notices: string[] = []
    const listener = await connection.listen('wf_outbox', id => { notices.push(id) })
    try {
      const origin = { tenantId: null, actor: { kind: 'system' } as const, now: new Date(), requestId: newId('req') }
      const input = { slug: 'example', planId: 'pln_example' }
      const rollback = new Error('Rollback fixture')
      await expect(outbox.transaction(origin, async tx => {
        await tx.query('INSERT INTO core.fixture VALUES ($1)', ['rolled-back'])
        await tx.emit('tenant.created', input, { subject: { type: 'tenant', id: 'rolled-back' } })
        throw rollback
      })).rejects.toBe(rollback)
      const committed = await outbox.transaction(origin, async tx => {
        await tx.query('INSERT INTO core.fixture VALUES ($1)', ['committed'])
        return tx.emit('tenant.created', input, { subject: { type: 'tenant', id: 'committed' } })
      })
      await pool.query("SELECT pg_catalog.pg_notify('wf_outbox', 'barrier')")
      await vi.waitFor(() => expect(notices).toEqual([committed.id, 'barrier']))
      expect(await pool.query('SELECT id FROM core.fixture')).toEqual([{ id: 'committed' }])
      expect(await pool.query('SELECT id, payload FROM core.outbox')).toEqual([{ id: committed.id, payload: committed }])
    } finally {
      await listener.unlisten()
    }
  })
})
