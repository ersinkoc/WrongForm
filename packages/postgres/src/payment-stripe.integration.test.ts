import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { standardFunctions } from '@wrongform/engine'
import { createIdentitySessions, createRateLimiter, createServerContext, createWrongformKernel, emptySchema, newId, parsePluginManifest,
  ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import { createHttpApp, createPaymentRefundRefreshRoute, createPaymentRefundRoute, createRespondentPaymentIntentRoute,
  createRespondentDraftRoute, createRespondentPaymentQuoteRoute, createRespondentResumeRoutes, createRespondentSubmitRoute,
  createSessionAuthenticator, createSubmissionDetailRoute,
  identifyAccessLink, respondentCheckoutReturnRoute, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { prepareSandboxReport, sandboxPaymentDetail, sandboxRefundDetail } from './payment-sandbox-report.js'
import { recordedStripeCheckout } from './stripe-checkout-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = new URL('https://checkout-fixture.example.test')
const returnPath = '/payments/checkout/return'
const pluginId = 'payment-stripe'
const versions = { 'core-fields': '1.0.0', 'core-functions': '1.0.0', [pluginId]: '0.1.0' }
const databasesEnabled = process.env.WRONGFORM_DATABASE_TESTS === '1'
const checkoutSchema = v.object({ paymentIntentId: v.string(), client: v.object({ kind: v.literal('redirect'), url: v.string() }) })
const refundSchema = v.object({ refundId: v.string(), amountMinor: v.number(), currency: v.string(), status: v.string() })

async function stripeAcceptance(apiKey: string, sandbox: boolean, loseRefundReply = false) {
  const recorded = recordedStripeCheckout()
  const directory = new URL('../../../plugins/payment-stripe/dist/', import.meta.url)
  const manifest = parsePluginManifest(JSON.parse(await readFile(new URL('plugin.json', directory), 'utf8')))
  const bundle: unknown = await import(/* @vite-ignore */ new URL('server.js', directory).href)
  const { default: setup } = v.object({ default: v.custom<(context: object) => void | Promise<void>>(value => typeof value === 'function') }).parse(bundle)
  return withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = randomBytes(32)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const draftKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','tenant:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    for (const [id, version] of Object.entries(versions)) {
      await pool.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,$2,'core','{}','installed')", [id, version])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
    }
    const versionId = newId('fv')
    const pageId = newId('pg')
    const quantityId = newId('nd')
    const paymentId = newId('nd')
    const base = emptySchema('en')
    const publication = { ...base, settings: { ...base.settings, saveAndResume: { enabled: true, emailLink: true, ttlDays: 2 } },
      pages: [{ id: pageId, children: [quantityId, paymentId] }], nodes: {
      [quantityId]: { id: quantityId, kind: 'field', type: 'core-fields/number', typeVersion: 1, key: 'quantity', props: {}, layout: { span: 12 } },
      [paymentId]: { id: paymentId, kind: 'field', type: pluginId + '/payment', typeVersion: 1, key: 'fee', layout: { span: 12 },
        props: { amount: 'money(quantity * 2.5, "EUR")', mode: 'capture', description: { en: 'WrongForm Stripe acceptance' } } },
    } }
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'stripe-fixture',$5,0,'fixture')
    `, [versionId, tenantId, formId, publication, versions])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
      ?? expect.unreachable('Expected the published checkout form')
    const started = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
    if (started.kind !== 'started') return expect.unreachable('Could not start the checkout form session')
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    let resumeToken: string | undefined
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, secretKeys, plugins: [], hookLogger: { warn() {}, error() {} },
      platformNotify: { async send(message) {
        const { url } = v.object({ url: v.string() }).parse(message.data)
        resumeToken = new URL(url).hash.slice(1)
        return { providerId: 'message' }
      } },
    })
    try {
      const secrets = kernel.secrets ?? expect.unreachable('Expected the tenant secret store')
      await secrets.put({ tenantId, owner: pluginId, name: 'api-key' }, apiKey)
      const stripe = createServerContext(manifest, kernel.registries, kernel.services, {
        reloading: true, events: kernel.events, secrets, requests: kernel.requests, approvedPermissions: new Set(manifest.permissions),
      })
      const context = stripe.context
      let createIsIdempotent = false
      let refundPosts = 0
      await setup(sandbox ? context : { fields: context.fields, paymentProviders: context.paymentProviders,
        events: context.events, secrets: context.secrets, net: {
          async fetch(url: string, init?: RequestInit) {
            const isRefund = new URL(url).pathname === '/v1/refunds' && init?.method === 'POST'
            if (isRefund) refundPosts++
            const result = await recorded.fetch(url, init)
            if (loseRefundReply && isRefund) throw new Error('Recorded refund response was lost')
            return result
          },
        } })
      stripe.seal()
      if (loseRefundReply) {
        const providers = kernel.registries.paymentProviders
        const stripeProvider = providers.get(pluginId + '/checkout') ?? expect.unreachable('Expected the Stripe contribution')
        providers.unregisterPlugin(pluginId)
        providers.registerForReload(pluginId, {
          ...stripeProvider,
          async checkoutAccount(config, signal) {
            const account = await stripeProvider.checkoutAccount(config, signal)
            if (!account.refunds) return expect.unreachable('Expected the Stripe refund contribution')
            return { ...account, refunds: { ...account.refunds, createIsIdempotent } }
          },
        })
      }
      const number = { name: 'number', kind: 'field', version: 1, exprType: 'number',
        propsSchema: v.strictObject({}), valueSchema: () => v.number() }
      kernel.registries.fields.registerForReload('core-fields', number)
      for (const definition of standardFunctions) {
        const contribution = { ...definition, callName: definition.name }
        kernel.registries.functions.registerForReload('core-functions', contribution)
      }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected management authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const core = { ...kernel, configurations: { forTenant: async () => ({ mode: 'test' }) }, isCurrentPlugin: (id: string) => Object.hasOwn(versions, id) }
      const notify = kernel.platformNotify ?? expect.unreachable('Expected the test notification channel')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createRespondentPaymentQuoteRoute({ database, kernel: core }),
          createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys }),
          ...createRespondentResumeRoutes({ database, kernel, draftKeys, publicUrl: origin.href, delivery: { notify, ready: async () => true } }),
          createRespondentPaymentIntentRoute({ database, kernel: core, secretKeys, publicUrl: origin }),
          createRespondentSubmitRoute({ database, kernel: core, masterKey, paymentKeys: secretKeys, publicUrl: origin, guard: () => 'allow' }),
          respondentCheckoutReturnRoute, createPaymentRefundRoute(core), createPaymentRefundRefreshRoute(core), createSubmissionDetailRoute(core)],
      })
      const post = (path: string, body: object, headers: Readonly<Record<string, string>>, key?: string) =>
        app.fetch(new Request(new URL(path, origin), { method: 'POST', body: JSON.stringify(body), headers: {
          ...headers, 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }),
        } }))
      let respondent = { Authorization: 'Bearer ' + started.token }
      const sessionPath = '/api/public/v1/sessions/' + started.session.id
      const values = { quantity: 2 }
      const quote = await post(sessionPath + '/payments/quote', { values }, respondent)
      expect(quote.status).toBe(200)
      expect(await quote.json()).toMatchObject({ amountMinor: 500, currency: 'EUR', mode: 'capture' })
      const opened = await post(sessionPath + '/payments/intent', { values }, respondent)
      expect(opened.status).toBe(200)
      const checkout = checkoutSchema.parse(await opened.json())
      expect(checkoutSchema.parse(await (await post(sessionPath + '/payments/intent', { values }, respondent)).json())).toEqual(checkout)
      const payload = { values, visitedPages: [pageId], clientDurationMs: 200, paymentIntentId: checkout.paymentIntentId }
      const postResponse = (body: typeof payload, key?: string) => post(sessionPath + '/submit', body, respondent, key)
      expect((await app.fetch(new Request(new URL(returnPath + '?status=paid', origin)))).status).toBe(200)
      const unpaidStatus = (await postResponse(payload)).status
      expect(unpaidStatus).toBe(402)
      if (sandbox) {
        const provider = kernel.registries.paymentProviders.get(pluginId + '/checkout') ?? expect.unreachable('Expected the Stripe contribution')
        const account = await kernel.requests.run({ tenantId, requestId: randomUUID(), locale: 'en', now: new Date(),
          actor: { kind: 'respondent', id: started.session.id }, permissions: { tenant: new Set(), workspaces: new Map() } },
        () => provider.checkoutAccount({ mode: 'test' }, AbortSignal.timeout(10_000)))
        await waitForSandboxPayment(checkout.client.url, async id => (await account.getIntent(id, AbortSignal.timeout(10_000))).status)
      } else {
        recorded.complete()
        await pool.query(`UPDATE core.payment_intents SET expires_at = statement_timestamp() - interval '1 second'
          WHERE tenant_id = $1 AND id = $2`, [tenantId, checkout.paymentIntentId])
        const expired = await post(sessionPath + '/payments/intent', { values }, respondent)
        expect(expired.status).toBe(409)
        expect(await expired.json()).toMatchObject({ code: 'conflict.payment_unavailable' })
        if (!loseRefundReply) {
          const draft = { pageId, values }
          const saved = await app.fetch(new Request(new URL(sessionPath + '/draft', origin), {
            method: 'PUT', body: JSON.stringify(draft), headers: { ...respondent, 'Content-Type': 'application/json' },
          }))
          expect(saved.status).toBe(204)
          expect((await post(sessionPath + '/resume-link', { email: 'resume@example.test' }, respondent)).status).toBe(204)
          const reopened = await post('/api/public/v1/sessions/resume',
            { token: resumeToken ?? expect.unreachable('Expected a saved draft link') }, {})
          expect(reopened.status).toBe(200)
          const fresh = v.object({ sessionToken: v.string(), bootstrap: v.unknown() }).parse(await reopened.json())
          expect(fresh.bootstrap).toMatchObject({ session: { id: started.session.id }, draft })
          expect((await post(sessionPath + '/payments/intent', { values, recoverCompleted: true }, respondent)).status).toBe(401)
          respondent = { Authorization: 'Bearer ' + fresh.sessionToken }
        }
        const recovered = await post(sessionPath + '/payments/intent', { values, recoverCompleted: true }, respondent)
        expect(recovered.status).toBe(200)
        const verification: unknown = await recovered.json()
        expect(verification).toMatchObject({ paymentIntentId: checkout.paymentIntentId })
        expect(verification).toHaveProperty('client', { kind: 'verify' })
      }
      const changedPriceStatus = (await postResponse({ ...payload, values: { quantity: 1 } })).status
      expect(changedPriceStatus).toBe(402)
      expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
      const submitKey = randomUUID()
      const submitted = await postResponse(payload, submitKey)
      expect(submitted.status).toBe(200)
      const reply: unknown = await submitted.json()
      const { submissionId } = v.object({ submissionId: v.string() }).parse(reply)
      expect(await (await postResponse(payload, submitKey)).json()).toEqual(reply)
      if (!sandbox) expect((await post(sessionPath + '/payments/intent', { values, recoverCompleted: true }, respondent)).status).toBe(409)
      const rows = await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])
      expect(rows).toEqual([{ id: submissionId }])
      const responsePath = '/api/v1/submissions/' + submissionId
      const refundPath = responsePath + '/payment/refunds'
      const manager = { Cookie: cookie, 'X-WF-CSRF': csrfToken }
      if (loseRefundReply) {
        const key = randomUUID()
        const refund = (requestKey: string) => post(refundPath, { amountMinor: 125 }, manager, requestKey)
        expect((await refund(key)).status).toBe(503)
        await pool.query("UPDATE core.payment_refunds SET claim_until = statement_timestamp() - interval '1 second' WHERE tenant_id = $1", [tenantId])
        expect((await refund(key)).status).toBe(409)
        createIsIdempotent = true
        expect((await refund(key)).status).toBe(409)
        expect((await refund(randomUUID())).status).toBe(409)
        expect(refundPosts).toBe(1)
        const [reservation] = await pool.query('SELECT id, status, create_is_idempotent, provider_refund_id FROM core.payment_refunds WHERE tenant_id = $1', [tenantId])
        expect(reservation).toMatchObject({ status: 'reserved', create_is_idempotent: false, provider_refund_id: null })
        const { id } = v.object({ id: v.string() }).parse(reservation)
        expect((await post(refundPath + '/' + id + '/refresh', {}, manager)).status).toBe(409)
        expect(refundPosts).toBe(1)
        return
      }
      const refunds: v.infer<typeof sandboxRefundDetail>[] = []
      for (const [requested, expected] of [[125, 125], [null, 375]] as const) {
        const key = randomUUID()
        const issued = await post(refundPath, { amountMinor: requested }, manager, key)
        expect(issued.status).toBe(200)
        const result = refundSchema.parse(await issued.json())
        expect(result).toMatchObject({ amountMinor: expected, currency: 'EUR' })
        if (result.status === 'pending') {
          await expect.poll(async () => refundSchema.parse(await (await post(refundPath + '/' + result.refundId + '/refresh', {}, manager)).json()).status,
            { timeout: 45_000, interval: 2_000 }).toBe('succeeded')
        } else expect(result.status).toBe('succeeded')
        const replay: unknown = await (await post(refundPath, { amountMinor: requested }, manager, key)).json()
        expect(replay).toEqual({ ...result, status: 'succeeded' })
        refunds.push(sandboxRefundDetail.parse(replay))
      }
      const detail = await app.fetch(new Request(new URL(responsePath, origin), { headers: { Cookie: cookie } }))
      expect(detail.status).toBe(200)
      const { payment } = sandboxPaymentDetail.parse(await detail.json())
      expect(payment).toEqual({ amountMinor: 500, currency: 'EUR', refundedMinor: 500, status: 'refunded' })
      if (sandbox) return { unpaidStatus, changedPriceStatus, storedResponses: rows.length, payment, refunds }
    } finally { await kernel.stop() }
  })
}

async function waitForSandboxPayment(url: string, status: (id: string) => Promise<string>) {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-stripe-sandbox-'))
  const file = join(directory, 'checkout-url')
  try {
    await writeFile(file, url + '\n', { mode: 0o600, flag: 'wx' })
    process.stdout.write(`Complete Stripe test Checkout using the URL in ${file}\n`)
    const id = new URL(url).pathname.split('/').at(-1) ?? ''
    await expect.poll(() => status(id), { timeout: 180_000, interval: 2_000 }).toBe('captured')
  } finally { await rm(directory, { recursive: true, force: true }) }
}

test.runIf(databasesEnabled)('checks out through the Stripe adapter and refunds the recorded response balance',
  { timeout: 35_000 }, async () => { await stripeAcceptance('sk_test_recordedWrongformCheckout', false) })

test.runIf(databasesEnabled)('keeps a single-attempt refund reserved when the provider reply is lost',
  { timeout: 35_000 }, async () => { await stripeAcceptance('sk_test_recordedWrongformCheckout', false, true) })

test.runIf(databasesEnabled && process.env.WRONGFORM_STRIPE_SANDBOX === '1')('accepts a real Stripe test Checkout and refunds it',
  { timeout: 300_000 }, async () => {
    const key = process.env.WRONGFORM_STRIPE_TEST_KEY
    if (!key || !/^(?:sk|rk)_test_[A-Za-z0-9]+$/u.test(key)) throw new Error('Provide a Stripe test-mode key in WRONGFORM_STRIPE_TEST_KEY')
    const report = prepareSandboxReport('stripe')
    const result = await stripeAcceptance(key, true)
    if (report) await report(result ?? expect.unreachable('Expected the completed sandbox evidence'))
  })
