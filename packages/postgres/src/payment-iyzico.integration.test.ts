import { createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { standardFunctions } from '@wrongform/engine'
import { createIdentitySessions, createRateLimiter, createServerContext, createWrongformKernel, emptySchema, formSchema, newId, parsePluginManifest,
  runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createFormPublicationRoutes, createHttpApp, createPaymentWebhookRoute, createSessionAuthenticator, createRespondentPaymentIntentRoute, createRespondentSubmitRoute, identifyAccessLink,
  postRespondentCheckoutReturnRoute, respondentCheckoutReturnRoute, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const pluginId = 'payment-iyzico'
const origin = new URL('https://iyzico-fixture.example.test')
const versions = { 'core-fields': '1.0.0', 'core-functions': '1.0.0', [pluginId]: '0.1.0' }
const buyer = { buyer_name: 'Checkout', buyer_surname: 'Fixture', identity_number: '00000000000', email: 'buyer@example.test',
  phone: '+905550000000', address: 'Example address', city: 'Istanbul', country: 'Turkey' }
const apiKey = 'sandbox-fixture-key'
const secretKey = 'sandbox-fixture-signing-key'
const token = 'sandbox-checkout-fixture-token'
const hostedUrl = 'https://sandbox-cpp.iyzipay.com/?token=' + token

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('verifies iyzico notifications and form submission through the packaged provider',
  { timeout: 35_000 }, async () => {
    const directory = new URL('../../../plugins/payment-iyzico/dist/', import.meta.url)
    const manifest = parsePluginManifest(JSON.parse(await readFile(new URL('plugin.json', directory), 'utf8')))
    const bundle: unknown = await import(/* @vite-ignore */ new URL('server.js', directory).href)
    const { default: setup } = v.object({ default: v.custom<(context: object) => void | Promise<void>>(value => typeof value === 'function') }).parse(bundle)
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const masterKey = randomBytes(32)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'forms:publish') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      for (const [id, version] of Object.entries(versions)) {
        await pool.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,$2,'core','{}','installed')", [id, version])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      const pageId = newId('pg')
      const paymentId = newId('nd')
      const checkoutFields = Object.fromEntries(Object.keys(buyer).map(key => [key, newId('nd')]))
      const buyerFields = Object.entries(checkoutFields).map(([key, id]) => [id, { id, key, kind: 'field', type: 'core-fields/text',
        typeVersion: 1, props: {}, sensitive: true, layout: { span: 12 } }] as const)
      const publication = formSchema.parse({ ...emptySchema('tr'), pages: [{ id: pageId, children: [...Object.values(checkoutFields), paymentId] }], nodes: {
        ...Object.fromEntries(buyerFields),
        [paymentId]: { id: paymentId, kind: 'field', type: pluginId + '/payment', typeVersion: 1, key: 'fee', layout: { span: 12 },
          props: { amount: 'money(5.25, "TRY")', mode: 'capture', description: { tr: 'Başvuru ücreti' }, checkoutFields } },
      } })
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
        await secrets.put({ tenantId, owner: pluginId, name: 'live-api-key' }, 'live-unused')
        await secrets.put({ tenantId, owner: pluginId, name: 'live-secret-key' }, 'live-unused')
        const plugin = createServerContext(manifest, kernel.registries, kernel.services, {
          reloading: true, events: kernel.events, secrets, requests: kernel.requests, approvedPermissions: new Set(manifest.permissions),
        })
        let initializations = 0
        let retrieves = 0
        let fraudStatus = 0
        let providerPaymentId = '12345'
        let price = 5.25
        const signature = (input: string) => createHmac('sha256', secretKey).update(input).digest('hex')
        const { events, fields, paymentProviders } = plugin.context
        await setup({ events, fields, paymentProviders, secrets: plugin.context.secrets, net: {
          fetch: async (url: string, init?: RequestInit) => {
            const target = new URL(url)
            expect(target.origin).toBe('https://sandbox-api.iyzipay.com')
            const headers = new Headers(init?.headers)
            const nonce = headers.get('x-iyzi-rnd') ?? expect.unreachable('Missing nonce')
            const raw = String(init?.body)
            const envelope = 'apiKey:' + apiKey + '&randomKey:' + nonce + '&signature:' + signature(nonce + target.pathname + raw)
            expect(headers.get('authorization')).toBe('IYZWSv2 ' + Buffer.from(envelope).toString('base64'))
            const request: unknown = JSON.parse(raw)
            const { conversationId } = v.object({ conversationId: v.string() }).parse(request)
            if (target.pathname === '/payment/iyzipos/checkoutform/initialize/auth/ecom') {
              initializations++
              expect(request).toMatchObject({ price: '5.25', paidPrice: '5.25', callbackUrl: origin.href + 'payments/checkout/return',
                buyer: { name: buyer.buyer_name, surname: buyer.buyer_surname, identityNumber: buyer.identity_number, email: buyer.email } })
              return Response.json({ status: 'success', conversationId, token, tokenExpireTime: 1800, paymentPageUrl: hostedUrl,
                signature: signature(conversationId + ':' + token) })
            }
            retrieves++
            expect(target.pathname).toBe('/payment/iyzipos/checkoutform/auth/ecom/detail')
            expect(request).toMatchObject({ token })
            const paymentStatus = fraudStatus === -1 ? 'FAILURE' : 'SUCCESS'
            return Response.json({ status: 'success', paymentStatus, paymentId: providerPaymentId, fraudStatus, currency: 'TRY', token,
              basketId: conversationId, conversationId, price: price.toFixed(4), paidPrice: price,
              signature: signature([paymentStatus, providerPaymentId, 'TRY', conversationId, conversationId, String(price), String(price), token].join(':')) })
          },
        } })
        plugin.seal()
        const text = { name: 'text', kind: 'field', version: 1, exprType: 'string',
          propsSchema: v.strictObject({}), valueSchema: () => v.string() }
        kernel.registries.fields.registerForReload('core-fields', text)
        for (const fn of standardFunctions) {
          const contribution = { ...fn, callName: fn.name }
          kernel.registries.functions.registerForReload('core-functions', contribution)
        }
        const core = { ...kernel, configurations: { forTenant: async () => ({}) }, isCurrentPlugin: (id: string) => Object.hasOwn(versions, id) }
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the organization authorizer')
        const sessions = createIdentitySessions(database, { masterKey })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createFormPublicationRoutes(core), createRespondentPaymentIntentRoute({ database, kernel: core, secretKeys, publicUrl: origin }),
            createRespondentSubmitRoute({ database, kernel: core, masterKey, paymentKeys: secretKeys, publicUrl: origin, guard: () => 'allow' }),
            createPaymentWebhookRoute({ database, kernel: core }), respondentCheckoutReturnRoute, postRespondentCheckoutReturnRoute],
        })
        const saveDraft = (draft: Readonly<Record<string, unknown>>) => pool.query(
          'UPDATE core.forms SET draft_schema = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, draft])
        const publish = () => app.fetch(new Request(new URL('/api/v1/forms/' + formId + '/publish', origin), {
          method: 'POST', headers: { Cookie: cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' }, body: '{}',
        }))
        await saveDraft({ ...publication, nodes: {
          ...publication.nodes, [paymentId]: {
            ...publication.nodes[paymentId], props: { ...publication.nodes[paymentId]?.props, checkoutFields: {} },
          },
        } })
        const incomplete = await publish()
        expect(incomplete.status, await incomplete.clone().text()).toBe(422)
        expect(await incomplete.json()).toMatchObject({ issues: expect.arrayContaining([
          { code: 'payment.checkout_fields_invalid', path: ['nodes', paymentId, 'props', 'checkoutFields'], message: expect.any(String) },
        ]) })
        const name = checkoutFields.buyer_name ?? expect.unreachable('Expected a mapped buyer name')
        await saveDraft({ ...publication, nodes: { ...publication.nodes, [name]: { ...publication.nodes[name], sensitive: false } } })
        expect((await publish()).status).toBe(422)
        await saveDraft(publication)
        const published = await publish()
        const publishedBody: unknown = await published.json()
        expect(published.status, JSON.stringify(publishedBody)).toBe(201)
        const { id: versionId } = v.object({ id: v.string() }).parse(publishedBody)
        const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
          ?? expect.unreachable('Expected the published checkout form')
        const started = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
        if (started.kind !== 'started') return expect.unreachable('Could not start the checkout form session')
        const post = (path: string, body: object) => app.fetch(new Request(new URL('/api/public/v1/sessions/' + started.session.id + '/' + path, origin), {
          method: 'POST', headers: { Authorization: 'Bearer ' + started.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }))
        const open = (values: object) => post('payments/intent', { values })
        expect((await open(buyer)).status).toBe(503)
        await secrets.put({ tenantId, owner: pluginId, name: 'sandbox-api-key' }, apiKey)
        await secrets.put({ tenantId, owner: pluginId, name: 'sandbox-secret-key' }, secretKey)
        expect((await open({ ...buyer, email: 'invalid' })).status).toBe(422)
        expect(initializations).toBe(0)
        const opened = await open(buyer)
        const reply: unknown = await opened.json()
        expect(opened.status, JSON.stringify(reply)).toBe(200)
        expect(reply).toMatchObject({ client: { kind: 'redirect', url: hostedUrl }, quote: { amountMinor: 525, currency: 'TRY' } })
        const { paymentIntentId } = v.object({ paymentIntentId: v.string() }).parse(reply)
        expect(await (await open(buyer)).json()).toEqual(reply)
        expect(initializations).toBe(1)
        const returned = await app.fetch(new Request(new URL('/payments/checkout/return', origin), {
          method: 'POST', body: new URLSearchParams({ token }),
        }))
        expect(returned.status).toBe(303)
        expect(retrieves).toBe(0)
        const notice = { iyziEventType: 'CHECKOUT_FORM_AUTH', iyziPaymentId: 12345, token,
          paymentConversationId: paymentIntentId, status: 'SUCCESS', iyziReferenceCode: 'delivery-one' }
        const signNotice = (status: string) => signature(secretKey + notice.iyziEventType + '12345' + token + paymentIntentId + status)
        const notify = (body: object, proof: string, header = 'X-IYZ-SIGNATURE-V3') => app.fetch(new Request(
          new URL(`/api/public/v1/payments/${tenantId}/${pluginId}/webhook`, origin), {
            method: 'POST', headers: { 'Content-Type': 'application/json', [header]: proof }, body: JSON.stringify(body),
          }))
        const eventRows = () => pool.query(`SELECT status, amount_minor::int AS amount, currency FROM core.payment_provider_events
          WHERE tenant_id = $1 AND payment_id = $2 ORDER BY status`, [tenantId, paymentIntentId])
        expect((await notify({ ...notice, token: 'other-checkout' }, signNotice('SUCCESS'))).status).toBe(401)
        expect((await notify(notice, signNotice('SUCCESS'), 'X-IYZ-SIGNATURE-V2')).status).toBe(401)
        expect(retrieves).toBe(0)
        expect((await notify(notice, signNotice('SUCCESS'))).status).toBe(503)
        expect(await eventRows()).toEqual([])
        const submit = () => post('submit', { values: buyer, visitedPages: [pageId], clientDurationMs: 200, paymentIntentId })
        expect((await submit()).status).toBe(402)
        fraudStatus = -1
        expect((await notify({ ...notice, status: 'FAILURE' }, signNotice('FAILURE'))).status).toBe(204)
        expect(await eventRows()).toEqual([{ status: 'failed', amount: 525, currency: 'TRY' }])
        fraudStatus = 1
        providerPaymentId = '67890'
        expect((await notify(notice, signNotice('SUCCESS'))).status).toBe(204)
        providerPaymentId = '12345'
        price = 6.25
        expect((await notify(notice, signNotice('SUCCESS'))).status).toBe(204)
        expect(await eventRows()).toEqual([{ status: 'failed', amount: 525, currency: 'TRY' }])
        price = 5.25
        expect((await notify(notice, signNotice('SUCCESS'))).status).toBe(204)
        expect((await notify({ ...notice, iyziPaymentId: '12345', iyziReferenceCode: 'different' }, signNotice('SUCCESS').toUpperCase())).status).toBe(204)
        expect(await eventRows()).toEqual([
          { status: 'captured', amount: 525, currency: 'TRY' }, { status: 'failed', amount: 525, currency: 'TRY' },
        ])
        expect(await pool.query(`SELECT type, payload->'data' AS data FROM core.outbox
          WHERE tenant_id = $1 AND type IN ('payment-iyzico.payment.captured', 'payment-iyzico.payment.failed') ORDER BY type`, [tenantId]))
          .toEqual(['captured', 'failed'].map(status => ({ type: 'payment-iyzico.payment.' + status,
            data: { paymentId: paymentIntentId, submissionId: null, amountMinor: 525, currency: 'TRY' } })))
        expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
        expect((await submit()).status).toBe(200)
        expect((await submit()).status).toBe(402)
        const rows = await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])
        expect(rows).toHaveLength(1)
      } finally { await kernel.stop() }
    })
  })
