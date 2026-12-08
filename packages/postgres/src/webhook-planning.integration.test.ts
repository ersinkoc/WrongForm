import { createHash } from 'node:crypto'
import { createWrongformKernel, EventProcessor, newId, runCoreMigrations } from '@wrongform/kernel'
import { registerWebhookPlanning } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('plans exact tenant subscriptions without persisting private event values', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 54))
    const foreign = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [foreign])
    const url = 'https://receiver.example.test/events'
    const scoped = newId('whk')
    const unscoped = newId('whk')
    for (const [id, tenant, formIds, status, events] of [
      [scoped, tenantId, [formId], 'active', ['submission.created', 'file.uploaded']],
      [unscoped, tenantId, null, 'active', ['submission.created', 'file.uploaded']],
      [newId('whk'), tenantId, [newId('frm')], 'active', ['submission.created']],
      [newId('whk'), tenantId, null, 'paused', ['submission.created']],
      [newId('whk'), tenantId, null, 'active', ['form.published']],
      [newId('whk'), foreign, null, 'active', ['submission.created', 'file.uploaded']],
    ] as const) {
      await pool.query("INSERT INTO core.webhooks (id,tenant_id,name,url,events,form_ids,status) VALUES ($1,$2,'Fixture',$3,$4,$5,$6)",
        [id, tenant, url, events, formIds, status])
    }

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { outbox, consumers } = kernel.events
      if (!outbox) expect.unreachable('Missing outbox')
      const planning = registerWebhookPlanning(consumers)
      const processor = new EventProcessor(outbox, consumers)
      const origin = { tenantId, actor: { kind: 'respondent' as const, id: newId('rs') }, now: new Date(), requestId: newId('req') }
      const versionId = newId('fv')
      const event = await outbox.transaction(origin, tx => tx.emit('submission.created', {
        formId, versionId, number: 42, values: { email: 'private@example.test' }, meta: { ip: '192.0.2.1', name: 'Private name' },
      }, { subject: { type: 'submission', id: newId('sub') } }))
      expect(consumers.match('tenant.created')).not.toContain(planning)
      expect(await processor.consume(planning.id, event)).toBe('consumed')
      expect(await processor.consume(planning.id, event)).toBe('duplicate')
      const rows = await pool.query(`
        SELECT webhook_id, tenant_id, form_id, target_hash, payload::jsonb AS payload, status
        FROM core.webhook_deliveries WHERE event_id = $1 ORDER BY webhook_id
      `, [event.id])
      const projected = { ...event, actor: { type: 'respondent', id: null }, data: { formId, versionId, number: 42 } }
      expect(rows).toEqual([scoped, unscoped].sort().map(webhook_id => ({
        webhook_id, tenant_id: tenantId, form_id: formId, target_hash: createHash('sha256').update(url).digest('hex'),
        payload: projected, status: 'pending',
      })))
      const enqueue = (id: string, webhookId: string, eventId: string) => database.withTenant(tenantId, tx => tx.query(`
        SELECT core.write_webhook_delivery_plan($1,$2,$3,$4,'submission.created',$5,$6,'{}')
      `, [id, tenantId, webhookId, eventId, formId, 'a'.repeat(64)]))
      await enqueue(newId('dlv'), scoped, event.id)
      await pool.query('DROP INDEX core.webhook_deliveries_initial_event_idx')
      await enqueue(newId('dlv'), scoped, event.id)
      expect(await pool.query('SELECT count(*)::int AS count FROM core.webhook_deliveries WHERE event_id = $1', [event.id]))
        .toEqual([{ count: 2 }])
      await expect(enqueue(newId('dlv'), newId('whk'), newId('evt'))).rejects.toMatchObject({ code: '23503' })

      const fileId = newId('fil')
      await pool.query(`
        INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,status,owner_type,owner_id)
        VALUES ($1,$2,'local',$3,'Private file name','image/png',144,'clean','theme','theme-fixture')
      `, [fileId, tenantId, `t/${tenantId}/2026/12/${fileId}`])
      const uploaded = await outbox.transaction(origin, tx => tx.emit('file.uploaded', {
        ownerType: 'theme', ownerId: 'theme-fixture', mime: 'image/png', size: 144,
      }, { subject: { type: 'file', id: fileId } }))
      expect(await processor.consume(planning.id, uploaded)).toBe('consumed')
      expect(await pool.query('SELECT webhook_id, payload::jsonb AS payload FROM core.webhook_deliveries WHERE event_id = $1', [uploaded.id]))
        .toEqual([{ webhook_id: unscoped, payload: { ...uploaded, actor: { type: 'respondent', id: null }, data: { formId: null, mime: 'image/png', size: 144 } } }])
    } finally { await kernel.stop() }
  })
}, 25_000)
