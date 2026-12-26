import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPaymentIntentStore, createPaymentRefundRefreshRoute, createPaymentRefundRoute, createSessionAuthenticator, createSubmissionDetailRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('authorizes and records idempotent full and partial response refunds',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 54)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      const plugin = 'payment-fixture'
      const provider = plugin + '/checkout'
      const version = '1.0.0'
      const versionId = newId('fv')
      const responseId = newId('sub')
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'refund',$5,0,'fixture')`, [versionId, tenantId, formId, emptySchema('en'), { [plugin]: version }])
      await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [responseId, tenantId, formId, versionId])
      await pool.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,$2,'core','{}','installed')",
        [plugin, version])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
      const paymentStore = createPaymentIntentStore(new SecretKeyRing(1, [{ version: 1, key: masterKey }]))
      const binding = 'refund-account-fixture'
      let currentBinding = binding
      let servesEarlierRelease = false
      const paymentScope = { tenantId, sessionId: newId('rs'), formId, formVersionId: versionId,
        providerBinding: createHash('sha256').update(JSON.stringify([tenantId, provider, version, binding])).digest('hex') }
      const quote = { fieldId: 'nd_01', fieldPath: ['fee'], provider, amountMinor: 1200, currency: 'EUR', mode: 'capture', description: 'Fee' } as const
      await database.withTenant(tenantId, async tx => {
        const claim = await paymentStore.claim(tx, paymentScope, quote)
        if (claim.kind !== 'claimed') expect.unreachable('Expected a new reservation')
        await paymentStore.complete(tx, paymentScope, quote, claim, {
          providerIntentId: 'provider-checkout-fixture', client: { kind: 'secret', value: 'sample-checkout' },
          expiresAt: new Date(Date.now() + 60_000),
        })
        const proof = await paymentStore.getPayable(tx, paymentScope, quote, claim.id) ?? expect.unreachable('Expected ready payment')
        expect(await paymentStore.consume(tx, paymentScope, quote, proof, responseId)).toBe(true)
      })

      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      const unreachable = async (): Promise<never> => { throw new Error('Unexpected checkout operation') }
      const providerCalls: { reference: string; amountMinor: number }[] = []
      const providerReads: string[] = []
      let refundedMinor = 0
      let failOnce = false
      let first = true
      let release = () => {}
      let started = () => {}
      const hold = new Promise<void>(resolve => { release = resolve })
      const began = new Promise<void>(resolve => { started = resolve })
      kernel.registries.paymentProviders.registerForReload(plugin, {
        name: 'checkout', configSchema: v.strictObject({}), currencies: ['EUR'], runtimeComponent: 'fixture',
        checkoutAccount: async () => ({
          binding: currentBinding, createIntent: unreachable, getIntent: unreachable,
          refunds: {
            refundable: async () => ({ capturedMinor: 1200, refundedMinor, currency: 'EUR' }),
            async create(providerIntentId, value) {
              expect(providerIntentId).toBe('provider-checkout-fixture')
              providerCalls.push(value)
              await pool.query('SELECT id FROM core.payment_intents WHERE tenant_id = $1 FOR UPDATE NOWAIT', [tenantId])
              if (first) {
                first = false
                started()
                await hold
                return { refundId: 'external-partial', status: 'pending', amountMinor: value.amountMinor, currency: 'EUR' }
              }
              if (failOnce) {
                failOnce = false
                refundedMinor = 1200
                throw new Error('Provider response lost after completing the refund')
              }
              return { refundId: 'external-final', status: 'succeeded', amountMinor: value.amountMinor, currency: 'EUR' }
            },
            async read(_intentId, id) {
              providerReads.push(id)
              refundedMinor = 500
              return { refundId: id, status: 'succeeded', amountMinor: 500, currency: 'EUR' }
            },
          },
        }),
      })
      try {
        const sessions = createIdentitySessions(database, { masterKey })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const refundKernel = { ...kernel, configurations: { forTenant: async () => ({}) }, isCurrentPlugin: (id: string) => id === plugin,
          runsPublishedPlugin: (id: string, published: string) => servesEarlierRelease && id === plugin && published === version }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [createSubmissionDetailRoute(kernel), createPaymentRefundRoute(refundKernel), createPaymentRefundRefreshRoute(refundKernel)],
        })
        const path = `https://forms.example.test/api/v1/submissions/${responseId}/payment/refunds`
        const view = async () => {
          const result = await app.fetch(new Request(path.replace('/payment/refunds', ''), { headers: { Cookie: cookie } }))
          const body: unknown = await result.json()
          expect(result.status, JSON.stringify(body)).toBe(200)
          return v.object({ payment: v.unknown() }).parse(body).payment
        }
        const send = (amountMinor: number | null, key: string, csrf = csrfToken) => app.fetch(new Request(path, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, 'X-WF-CSRF': csrf, Cookie: cookie },
          body: JSON.stringify({ amountMinor }),
        }))
        const refresh = (id: string, csrf = csrfToken) => app.fetch(new Request(`${path}/${id}/refresh`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-WF-CSRF': csrf, Cookie: cookie }, body: '{}',
        }))
        const partial = 'fixture-partial-refund-key'
        const full = 'fixture-full-refund-key'
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await send(500, partial)).status).toBe(403)
        expect(await view()).toEqual({ amountMinor: 1200, currency: 'EUR', status: 'captured', refundedMinor: 0, refunds: [] })
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await send(500, partial, '')).status).toBe(403)
        expect((await send(1201, partial)).status).toBe(409)
        expect(providerCalls).toEqual([])

        const opening = send(500, partial)
        await began
        try {
          expect((await send(500, partial)).status).toBe(409)
          expect((await send(null, full)).status).toBe(409)
          expect((await send(501, partial)).status).toBe(409)
        } finally { release() }
        const pending = await opening
        const pendingReceipt = await pending.json()
        expect(pending.status, JSON.stringify(pendingReceipt)).toBe(200)
        const { refundId } = v.object({ refundId: v.string() }).parse(pendingReceipt)
        expect(pendingReceipt).toEqual({ refundId, amountMinor: 500, currency: 'EUR', status: 'pending' })
        expect(await view()).toEqual({ amountMinor: 1200, currency: 'EUR', status: 'captured', refundedMinor: 0,
          refunds: [{ refundId, amountMinor: 500, status: 'pending', createdAt: expect.any(String) }] })
        expect((await refresh(refundId, '')).status).toBe(403)
        expect((await refresh(newId('prf'))).status).toBe(404)
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await refresh(refundId)).status).toBe(403)
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        currentBinding = 'replacement-account-fixture'
        expect((await refresh(refundId)).status).toBe(503)
        expect(providerReads).toEqual([])
        currentBinding = binding
        // The built-in provider was updated after the form was published.
        await pool.query("UPDATE core.plugin_installations SET version = '1.1.0' WHERE plugin_id = $1", [plugin])
        expect((await refresh(refundId)).status).toBe(503)
        expect(providerReads).toEqual([])
        servesEarlierRelease = true
        expect(await (await refresh(refundId)).json()).toEqual({ refundId, amountMinor: 500, currency: 'EUR', status: 'succeeded' })
        expect(await (await refresh(refundId)).json()).toEqual({ refundId, amountMinor: 500, currency: 'EUR', status: 'succeeded' })
        expect(providerCalls).toHaveLength(1)
        expect(providerReads).toEqual(['external-partial'])
        await pool.query(`INSERT INTO core.payment_provider_events (tenant_id, provider, delivery_id, payment_id, status, amount_minor, currency)
          SELECT tenant_id, provider, 'fixture-partial-delivery', id, 'refunded', 500, currency FROM core.payment_intents
          WHERE tenant_id = $1 AND consumed_by = $2`, [tenantId, responseId])
        expect(await view()).toEqual({ amountMinor: 1200, currency: 'EUR', status: 'partially_refunded', refundedMinor: 500,
          refunds: [{ refundId, amountMinor: 500, status: 'succeeded', createdAt: expect.any(String) }] })

        failOnce = true
        expect((await send(null, full)).status).toBe(503)
        expect(providerCalls).toHaveLength(2)
        const original = providerCalls[1] ?? expect.unreachable('Expected the full balance request')
        expect(original.amountMinor).toBe(700)
        await pool.query("UPDATE core.payment_refunds SET created_at = now() - interval '16 minutes', claim_until = now() - interval '1 second' WHERE tenant_id = $1 AND id = $2",
          [tenantId, original.reference])
        expect((await send(null, full)).status).toBe(409)
        expect((await refresh(original.reference)).status).toBe(409)
        expect(providerCalls).toHaveLength(2)
        expect(await view()).toEqual({ amountMinor: 1200, currency: 'EUR', status: 'partially_refunded', refundedMinor: 500, refunds: [
          { refundId: original.reference, amountMinor: 700, status: 'reserved', createdAt: expect.any(String) },
          { refundId, amountMinor: 500, status: 'succeeded', createdAt: expect.any(String) },
        ] })
        await pool.query("UPDATE core.payment_refunds SET created_at = now() - interval '2 minutes' WHERE tenant_id = $1 AND id = $2",
          [tenantId, original.reference])
        const completed = await send(null, full)
        expect(await completed.json()).toEqual({ refundId: original.reference, amountMinor: 700, currency: 'EUR', status: 'succeeded' })
        expect(providerCalls[2]).toEqual(original)
        expect((await send(null, full)).status).toBe(200)
        expect((await send(700, full)).status).toBe(409)
        expect((await send(1, 'fixture-extra-refund-key')).status).toBe(409)
        expect(providerCalls).toHaveLength(3)
        expect(await view()).toMatchObject({ amountMinor: 1200, status: 'refunded', refundedMinor: 1200 })
        expect(await pool.query("SELECT action FROM core.audit_log WHERE tenant_id = $1 AND action = 'payment.refund_requested' ORDER BY seq", [tenantId]))
          .toEqual([{ action: 'payment.refund_requested' }, { action: 'payment.refund_requested' }])
        expect(await pool.query('SELECT amount_minor::int AS amount, status FROM core.payment_refunds WHERE tenant_id = $1 ORDER BY amount', [tenantId]))
          .toEqual([{ amount: 500, status: 'succeeded' }, { amount: 700, status: 'succeeded' }])
      } finally { release(); await kernel.stop() }
    })
  })
