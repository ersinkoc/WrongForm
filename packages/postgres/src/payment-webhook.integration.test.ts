import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPaymentIntentStore, createPaymentWebhookRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const providerId = 'payment-fixture'
const provider = providerId + '/checkout'
const version = '1.0.0'
const binding = 'fixture-account'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records matching signed payment events once in the issuing organization',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const tenantId = newId('tnt')
      const otherTenant = newId('tnt')
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('payment-notices','Fixture','{}')")
      await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES
        ($1,'payment-one','First','payment-notices','active'),($2,'payment-two','Second','payment-notices','active')`, [tenantId, otherTenant])
      await pool.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,$2,'core','{}','installed')",
        [providerId, version])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$3,true),($2,$3,true)',
        [tenantId, otherTenant, providerId])
      const database = identityDatabase(pool, ['plugins'])
      let servesEarlierRelease = false
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      const store = createPaymentIntentStore(new SecretKeyRing(1, [{ version: 1, key: new Uint8Array(32).fill(13) }]))
      const quote = { fieldId: 'nd_01', fieldPath: ['fee'], provider, amountMinor: 1250, currency: 'EUR', mode: 'capture',
        description: 'Application fee' } as const
      async function seed(owner: string, providerIntentId: string, publication = { formId: newId('frm'), formVersionId: newId('fv') }) {
        const scope = {
          tenantId: owner, sessionId: newId('rs'), ...publication,
          providerBinding: createHash('sha256').update(JSON.stringify([owner, provider, version, binding])).digest('hex'),
        }
        return database.withTenant(owner, async tx => {
          const reservation = await store.claim(tx, scope, quote)
          if (reservation.kind !== 'claimed') expect.unreachable('Expected a new reservation')
          await expect(store.complete(tx, scope, quote, reservation, { providerIntentId,
            client: { kind: 'secret', value: 'sample-checkout' }, expiresAt: new Date(Date.now() + 60_000),
          })).resolves.toMatchObject({ kind: 'ready' })
          return reservation.id
        })
      }

      try {
        const paymentId = await seed(tenantId, 'checkout-first')
        const failedPayment = await seed(tenantId, 'checkout-failed')
        await seed(otherTenant, 'checkout-second')
        const unreachable = async (): Promise<never> => { throw new Error('Unexpected checkout operation') }
        const noticeInput = v.strictObject({
          deliveryId: v.string(), paymentId: v.string(), providerIntentId: v.string(),
          status: v.enum(['captured', 'failed', 'refunded']), amountMinor: v.number(), originalAmountMinor: v.number(), currency: v.string(),
        })
        kernel.registries.paymentProviders.registerForReload(providerId, {
          name: 'checkout', configSchema: v.strictObject({}), currencies: ['EUR'], runtimeComponent: 'fixture', checkoutAccount: unreachable,
          async handleWebhook(request) {
            const current = kernel.requests.require()
            const proof = current.tenantId === tenantId ? 'first-fixture-proof' : 'second-fixture-proof'
            if (request.headers.get('stripe-signature') !== proof) return { kind: 'invalid' }
            return { kind: 'verified', binding, ...noticeInput.parse(await request.json()) }
          },
        })
        const payload = v.strictObject({ paymentId: v.string(), submissionId: v.string().nullable(), amountMinor: v.number(), currency: v.string() })
        kernel.events.catalog.define(providerId, 'payment.captured', 1, payload)
        kernel.events.catalog.define(providerId, 'payment.failed', 1, payload)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests },
          rateLimiter: createRateLimiter(database, { secret: new Uint8Array(32).fill(15) }),
          routes: [createPaymentWebhookRoute({ database, kernel: {
            ...kernel, configurations: { forTenant: async () => ({}) }, isCurrentPlugin: id => id === providerId,
            runsPublishedPlugin: (id, published) => servesEarlierRelease && id === providerId && published === version,
          } })],
        })
        const notice = { deliveryId: 'evt_first', paymentId, providerIntentId: 'checkout-first', status: 'captured',
          amountMinor: 1250, originalAmountMinor: 1250, currency: 'EUR' }
        const send = (body: object, owner = tenantId, signature: string | null = 'first-fixture-proof') => app.fetch(new Request(
          `https://forms.example.test/api/public/v1/payments/${owner}/${providerId}/webhook`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(signature && { 'Stripe-Signature': signature }) },
            body: JSON.stringify(body),
          },
        ))
        expect((await send(notice, tenantId, null)).status).toBe(401)
        expect((await send(notice, otherTenant)).status).toBe(401)
        expect((await send({ large: 'x'.repeat(262_144) })).status).toBe(413)
        expect((await send(notice, otherTenant, 'second-fixture-proof')).status).toBe(204)
        expect((await send({ ...notice, amountMinor: 1249 })).status).toBe(204)
        expect((await send({ ...notice, originalAmountMinor: 2500, status: 'refunded', amountMinor: 500 })).status).toBe(204)
        expect(await pool.query('SELECT delivery_id FROM core.payment_provider_events')).toEqual([])

        const results = await Promise.all([send(notice), send(notice)])
        expect(results.map(response => response.status)).toEqual([204, 204])
        expect((await send({ ...notice, deliveryId: 'evt_late_failure', status: 'failed' })).status).toBe(204)
        expect((await send({ ...notice, deliveryId: 'evt_repeat_capture' })).status).toBe(204)
        const submissionId = newId('sub')
        await pool.query('UPDATE core.payment_intents SET consumed_by = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, paymentId, submissionId])
        const refunded = { ...notice, deliveryId: 'evt_refund', status: 'refunded', amountMinor: 500 }
        expect((await send(refunded)).status).toBe(500)
        expect(await pool.query('SELECT delivery_id FROM core.payment_provider_events')).toEqual([{ delivery_id: 'evt_first' }])
        kernel.events.catalog.define(providerId, 'payment.refunded', 1, payload)
        expect((await send(refunded)).status).toBe(204)
        expect((await send({ ...refunded, deliveryId: 'evt_late_partial', amountMinor: 100 })).status).toBe(204)
        expect((await send({ ...refunded, deliveryId: 'evt_full_refund', amountMinor: 1250 })).status).toBe(204)
        expect(await pool.query('SELECT tenant_id, delivery_id, amount_minor::int AS amount FROM core.payment_provider_events ORDER BY amount_minor, delivery_id'))
          .toEqual([{ tenant_id: tenantId, delivery_id: 'evt_refund', amount: 500 },
            { tenant_id: tenantId, delivery_id: 'evt_first', amount: 1250 }, { tenant_id: tenantId, delivery_id: 'evt_full_refund', amount: 1250 }])
        expect(await pool.query(`SELECT tenant_id,type,payload->'data' AS data FROM core.outbox
          WHERE type LIKE 'payment-fixture.payment.%' ORDER BY type, (payload #>> '{data,amountMinor}')::bigint`))
          .toEqual([['captured', 1250], ['refunded', 500], ['refunded', 1250]].map(([status, amountMinor]) => ({
            tenant_id: tenantId, type: `payment-fixture.payment.${status}`,
            data: { paymentId, submissionId: status === 'captured' ? null : submissionId, amountMinor, currency: 'EUR' },
          })))
        const failed = { ...notice, paymentId: failedPayment, providerIntentId: 'checkout-failed', deliveryId: 'evt_failed', status: 'failed' }
        expect((await send(failed)).status).toBe(204)
        expect((await send(failed)).status).toBe(204)
        expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'payment-fixture.payment.failed'", [tenantId]))
          .toEqual([{ data: { paymentId: failedPayment, submissionId: null, amountMinor: 1250, currency: 'EUR' } }])
        const workspaceId = newId('ws')
        const publication = { formId: newId('frm'), formVersionId: newId('fv') }
        await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Payments')", [workspaceId, tenantId])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'Payments','payments','draft','{}','fixture')`, [publication.formId, tenantId, workspaceId])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,'{}','fixture',$4,0,'fixture')`, [publication.formVersionId, tenantId, publication.formId, { [providerId]: version }])
        const earlier = await seed(tenantId, 'checkout-earlier', publication)
        await pool.query("UPDATE core.plugin_installations SET version = '1.1.0' WHERE plugin_id = $1", [providerId])
        const earlierNotice = { ...notice, paymentId: earlier, providerIntentId: 'checkout-earlier', deliveryId: 'evt_earlier' }
        const recorded = () => pool.query('SELECT delivery_id FROM core.payment_provider_events WHERE payment_id = $1', [earlier])
        expect((await send(earlierNotice)).status).toBe(204)
        expect(await recorded()).toEqual([])
        servesEarlierRelease = true
        expect((await send(earlierNotice)).status).toBe(204)
        expect(await recorded()).toEqual([{ delivery_id: 'evt_earlier' }])
        await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, providerId])
        expect((await send(notice)).status).toBe(401)
      } finally { await kernel.stop() }
    })
  })
