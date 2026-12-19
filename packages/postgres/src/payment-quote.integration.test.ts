import { v } from '@oxog/vld'
import { standardFunctions } from '@wrongform/engine'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, paymentFieldPropsSchema, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createRespondentPaymentIntentRoute, createRespondentPaymentQuoteRoute, createRespondentSubmitRoute, identifyAccessLink, postRespondentCheckoutReturnRoute, respondentCheckoutReturnRoute, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('quotes and verifies a published payment for the authorized respondent session',
  { timeout: 35_000 }, async () => {
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const { tenantId, formId, userId } = await seedRealtimeFormRows(pool)
      const database = identityDatabase(pool, ['tenancy', 'plugins'])
      const versionId = newId('fv')
      const nextVersion = newId('fv')
      const provider = 'payment-fixture'
      const pluginLock = { 'core-fields': '1.0.0', 'core-functions': '1.0.0', [provider]: '1.0.0' }
      for (const id of Object.keys(pluginLock)) {
        await pool.query("INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status) VALUES ($1,'1.0.0','core','{}','installed')", [id])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, id])
      }
      const base = emptySchema('tr')
      const field = { kind: 'field', typeVersion: 1, props: {}, layout: { span: 12 } }
      const pay = {
        ...field, type: provider + '/payment',
        props: { amount: 'money(quantity * 2.5 + if(discount == null, 0, discount) + if(skipped_discount == null, 0, skipped_discount), if(quantity == 3, "USD", "TRY"))',
          mode: 'authorize', description: { tr: 'Başvuru ücreti' }, checkoutFields: { buyer_name: 'nd_08' } },
      }
      const publication = { ...base, settings: { ...base.settings, mode: 'wizard' }, pages: [
        { id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_08'], next: [{ when: 'true', goto: 'pg_03' }] },
        { id: 'pg_02', children: ['nd_03', 'nd_07'] },
        { id: 'pg_03', children: ['nd_04', 'nd_05', 'nd_06'] },
      ], nodes: {
        nd_01: { ...field, id: 'nd_01', type: 'core-fields/number', key: 'quantity' },
        nd_02: { ...field, id: 'nd_02', type: 'core-fields/number', key: 'discount', logic: { visible: 'false' } },
        nd_03: { ...pay, id: 'nd_03', key: 'skipped_payment' },
        nd_04: { ...pay, id: 'nd_04', key: 'fee' },
        nd_05: { ...pay, id: 'nd_05', key: 'disabled_payment', logic: { enabled: 'false' } },
        nd_06: { ...pay, id: 'nd_06', key: 'second_payment', logic: { visible: 'quantity > 3' } },
        nd_08: { ...field, id: 'nd_08', type: 'core-fields/text', key: 'name', sensitive: true, logic: { visible: 'quantity >= 1' } },
        nd_07: { ...field, id: 'nd_07', type: 'core-fields/number', key: 'skipped_discount' },
      } }
      await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4,'first',$5,0,$6), ($7,$2,$3,2,$8,'second','{}',0,$6)`,
      [versionId, tenantId, formId, publication, pluginLock, userId, nextVersion, base])
      const publish = (id: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
        [tenantId, formId, id])
      await publish(versionId)
      const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
        ?? expect.unreachable('Expected the published public link')
      async function start(expectedVersionId: string) {
        const session = await startRespondentSession({ database, location, expectedVersionId,
          now: new Date(), requestedLocale: null, acceptLanguage: null })
        return session.kind === 'started' ? session : expect.unreachable('Expected a respondent session')
      }
      const original = await start(versionId)
      const another = await start(versionId)
      await publish(nextVersion)
      const current = await start(nextVersion)
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      const unreachable = async (): Promise<never> => { throw new Error('Unexpected provider operation') }
      const calls: unknown[] = []
      const reads: string[] = []
      let accountBinding = 'test-merchant-1'
      let loseCheckoutReply = false
      let createIsIdempotent = true
      let status: 'pending' | 'captured' | 'authorized' = 'pending'
      let paidAmount = 500
      let paidCurrency = 'TRY'
      let release = () => {}
      let begin = () => {}
      const started = new Promise<void>(resolve => { begin = resolve })
      const blocked = new Promise<void>(resolve => { release = resolve })
      const providerDef = { name: 'fixture', configSchema: v.strictObject({}), currencies: ['TRY'], checkoutDataKeys: ['buyer_name'],
        checkoutAccount: async () => ({
          binding: accountBinding, createIsIdempotent,
          async createIntent(input: unknown) {
            calls.push(input)
            if (loseCheckoutReply) throw new Error('Recorded checkout response was lost')
            begin()
            await blocked
            return { intentId: 'external-checkout-one', client: { kind: 'secret' as const, value: 'test-checkout' },
              expiresAt: new Date(Date.now() + 60_000).toISOString() }
          },
          async getIntent(id: string) {
            reads.push(id)
            return { status, amountMinor: paidAmount, currency: paidCurrency }
          },
        }),
        handleWebhook: unreachable, refund: unreachable, runtimeComponent: 'payment' }
      kernel.registries.paymentProviders.registerForReload(provider, providerDef)
      const number = { name: 'number', kind: 'field', version: 1, exprType: 'number', propsSchema: v.strictObject({}),
        valueSchema: () => v.number() }
      kernel.registries.fields.registerForReload('core-fields', number)
      const text = { name: 'text', kind: 'field', version: 1, exprType: 'string',
        propsSchema: v.strictObject({}), valueSchema: () => v.string() }
      kernel.registries.fields.registerForReload('core-fields', text)
      const payment = { name: 'payment', kind: 'field', version: 1, exprType: 'null', propsSchema: paymentFieldPropsSchema,
        expressions: { amount: 'money' }, valueSchema: () => v.null() }
      kernel.registries.fields.registerForReload(provider, payment)
      for (const fn of standardFunctions) {
        const contribution = { ...fn, callName: fn.name }
        kernel.registries.functions.registerForReload('core-functions', contribution)
      }

      try {
        const masterKey = new Uint8Array(32).fill(17)
        const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
        const paymentKernel = { ...kernel, configurations: { forTenant: async () => ({}) }, isCurrentPlugin: (id: string) => Object.hasOwn(pluginLock, id) }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests },
          rateLimiter: createRateLimiter(database, { secret: new Uint8Array(32).fill(17) }),
          routes: [createRespondentPaymentQuoteRoute({ database, kernel: paymentKernel }),
            createRespondentPaymentIntentRoute({ database, kernel: paymentKernel, secretKeys, publicUrl: new URL('https://installation.example.test') }),
            respondentCheckoutReturnRoute, postRespondentCheckoutReturnRoute,
            createRespondentSubmitRoute({ database, kernel: paymentKernel, masterKey, paymentKeys: secretKeys,
              publicUrl: new URL('https://forms.example.test'), guard: () => 'allow' })],
        })
        const call = (body: object, bearer: string | null = original.token, sessionId = original.session.id,
          action = 'payments/quote', idempotencyKey?: string) =>
          app.fetch(new Request('https://forms.example.test/api/public/v1/sessions/' + sessionId + '/' + action, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }),
              ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }) },
            body: JSON.stringify(body),
          }))
        expect((await call({ values: { quantity: 2 } }, null)).status).toBe(401)
        expect((await call({ values: { quantity: 2 }, amountMinor: 1 })).status).toBe(422)
        expect((await call({ values: { quantity: 2 } }, current.token, original.session.id)).status).toBe(401)

        const result = await call({ values: { quantity: 2, discount: -499, skipped_discount: -499, fee: 1 } })
        const body = await result.json()
        expect(result.status, JSON.stringify(body)).toBe(200)
        expect(result.headers.get('cache-control')).toBe('no-store')
        expect(body).toEqual({ fieldId: 'nd_04', fieldPath: ['fee'], provider: 'payment-fixture/fixture', amountMinor: 500,
          currency: 'TRY', mode: 'authorize', description: 'Başvuru ücreti' })

        for (const [response, code] of [
          [await call({ values: { quantity: 4 } }), 'validation.payment_field'],
          [await call({ values: { quantity: -2 } }), 'validation.payment_quote'],
          [await call({ values: { quantity: 2 } }, current.token, current.session.id), 'validation.payment_field'],
        ] as const) {
          expect(response.status).toBe(422)
          expect(await response.json()).toMatchObject({ code })
        }
        const unsupported = await call({ values: { quantity: 3 } })
        expect(unsupported.status).toBe(422)
        expect(await unsupported.json()).toMatchObject({ code: 'validation.payment_currency' })
        expect(calls).toEqual([])
        const checkout = (values: object, bearer: string | null = original.token) =>
          call({ values }, bearer, original.session.id, 'payments/intent')
        expect((await checkout({ quantity: 2 }, null)).status).toBe(401)
        expect((await checkout({ quantity: 2 }, another.token)).status).toBe(401)
        expect((await call({ values: { quantity: 2 }, amountMinor: 1 }, original.token, original.session.id, 'payments/intent')).status).toBe(422)
        const values = { quantity: 2, name: 'First fixture buyer' }
        for (const invalid of [{ quantity: 2 }, { ...values, quantity: 0.5 }]) {
          const denied = await checkout(invalid)
          expect(denied.status).toBe(422)
          expect(await denied.json()).toMatchObject({ code: 'validation.payment_checkout_data' })
        }
        expect(calls).toEqual([])
        const opening = checkout(values)
        await started
        try {
          const concurrent = await checkout(values)
          expect(concurrent.status).toBe(409)
          expect(await concurrent.json()).toMatchObject({ code: 'conflict.payment_pending' })
        } finally { release() }
        const opened = await opening
        const instructions = await opened.json()
        expect(opened.status, JSON.stringify(instructions)).toBe(200)
        expect(opened.headers.get('cache-control')).toBe('no-store')
        expect(instructions).toEqual({ paymentIntentId: expect.stringMatching(/^pmt_/u),
          client: { kind: 'secret', value: 'test-checkout' }, expiresAt: expect.any(String), quote: body })
        const { paymentIntentId } = v.object({ paymentIntentId: v.string() }).parse(instructions)
        expect(await (await checkout({ ...values, skipped_discount: -499 })).json()).toEqual(instructions)
        expect(calls).toEqual([{ reference: paymentIntentId, amountMinor: 500, currency: 'TRY',
          mode: 'authorize', description: 'Başvuru ücreti', returnUrl: 'https://installation.example.test/payments/checkout/return', checkoutData: { buyer_name: values.name } }])

        const changedBuyer = { ...values, name: 'Second fixture buyer' }
        const changed = await checkout(changedBuyer)
        expect(changed.status).toBe(409)
        expect(await changed.text()).not.toContain(changedBuyer.name)
        expect(calls).toHaveLength(1)
        const [reservation] = await pool.query(`SELECT checkout_data_key_version AS version,
          encode(checkout_data_ciphertext, 'hex') AS ciphertext FROM core.payment_intents WHERE tenant_id = $1 AND id = $2`,
        [tenantId, paymentIntentId])
        expect(reservation).toEqual({ version: 1, ciphertext: expect.stringMatching(/^[0-9a-f]+$/u) })
        expect(reservation?.ciphertext).not.toContain(Buffer.from(values.name).toString('hex'))

        const postedReturn = await app.fetch(new Request(
          'https://installation.example.test/payments/checkout/return?next=https://other.example.test/', {
            method: 'POST',
            headers: { Origin: 'https://sandbox-cpp.iyzipay.com' },
            body: new URLSearchParams({ token: 'untrusted-checkout-token', status: 'paid' }),
          }))
        expect(postedReturn.status).toBe(303)
        expect(postedReturn.headers.get('location')).toBe('/payments/checkout/return')
        expect(postedReturn.headers.get('cache-control')).toBe('no-store')
        expect(postedReturn.headers.get('referrer-policy')).toBe('no-referrer')
        expect(await postedReturn.text()).toBe('')
        expect((await app.fetch(new Request(new URL(postedReturn.headers.get('location') ?? '', 'https://installation.example.test')))).status).toBe(200)
        expect(await pool.query('SELECT payment_id FROM core.payment_provider_events WHERE tenant_id = $1', [tenantId])).toEqual([])
        const returnPage = await app.fetch(new Request('https://forms.example.test/payments/checkout/return?status=paid&checkout=unexpected', {
          headers: { 'Accept-Language': 'tr' },
        }))
        expect(returnPage.status).toBe(200)
        expect(returnPage.headers.get('cache-control')).toBe('no-store')
        const returnDocument = await returnPage.text()
        expect(returnDocument).toContain('Formunuza dönün')
        expect(returnDocument).not.toContain('unexpected')
        expect(reads).toEqual([])

        const response = { values, visitedPages: ['pg_01', 'pg_03'], clientDurationMs: 200 }
        const submit = (body: object, session = original, key?: string) => call(body, session.token, session.session.id, 'submit', key)
        const paid = { ...response, paymentIntentId }
        expect((await submit(response)).status).toBe(402)
        expect((await submit(paid, another)).status).toBe(402)
        expect((await submit(paid, current)).status).toBe(402)
        expect((await submit({ ...paid, values: { ...values, quantity: 1 } })).status).toBe(402)
        accountBinding = 'test-merchant-2'
        expect((await checkout(values)).status).toBe(409)
        expect((await submit(paid)).status).toBe(402)
        accountBinding = 'test-merchant-1'
        expect((await submit({ ...paid, values: changedBuyer })).status).toBe(402)
        expect(reads).toEqual([])
        expect((await submit(paid)).status).toBe(402)
        status = 'captured'
        expect((await submit(paid)).status).toBe(402)
        status = 'authorized'
        paidAmount = 499
        expect((await submit(paid)).status).toBe(402)
        expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([])
        paidAmount = 500
        paidCurrency = 'USD'
        expect((await submit(paid)).status).toBe(402)
        paidCurrency = 'TRY'
        const readsBeforeCorrection = reads.length
        const correction = await submit({ ...paid, values: { ...values, quantity: 'two' } })
        expect(correction.status).toBe(422)
        expect(await correction.json()).toMatchObject({ issues: [{ path: ['quantity'] }] })
        expect(reads).toHaveLength(readsBeforeCorrection)
        expect(await pool.query('SELECT consumed_by FROM core.payment_intents WHERE tenant_id = $1 AND id = $2',
          [tenantId, paymentIntentId])).toEqual([{ consumed_by: null }])
        expect(calls).toHaveLength(1)
        const key = 'payment-fixture-success'
        const [save, repeated] = await Promise.all([submit(paid, original, key), submit(paid, original, key)])
        const receipt = await save.json()
        expect(save.status, JSON.stringify(receipt)).toBe(200)
        const { submissionId } = v.object({ submissionId: v.string() }).parse(receipt)
        expect(repeated.status).toBe(200)
        expect(await repeated.json()).toEqual(receipt)
        expect(await pool.query('SELECT consumed_by FROM core.payment_intents WHERE tenant_id = $1 AND id = $2',
          [tenantId, paymentIntentId])).toEqual([{ consumed_by: submissionId }])
        const verified = reads.length
        expect(await (await submit(paid, original, key)).json()).toEqual(receipt)
        expect((await submit(paid)).status).toBe(402)
        expect(reads).toHaveLength(verified)
        expect(await pool.query('SELECT id FROM core.submissions WHERE tenant_id = $1', [tenantId])).toEqual([{ id: submissionId }])

        createIsIdempotent = false
        loseCheckoutReply = true
        const lost = () => call({ values }, another.token, another.session.id, 'payments/intent')
        const beforeLost = calls.length
        expect((await lost()).status).toBe(503)
        await pool.query(`UPDATE core.payment_intents SET claim_until = statement_timestamp() - interval '1 second'
          WHERE tenant_id = $1 AND session_id = $2`, [tenantId, another.session.id])
        expect((await lost()).status).toBe(409)
        createIsIdempotent = true
        expect((await lost()).status).toBe(409)
        expect(calls).toHaveLength(beforeLost + 1)

        const openapi = await app.fetch(new Request('https://forms.example.test/api/v1/openapi.json'))
        expect(openapi.status).toBe(200)
        expect(await openapi.json()).toMatchObject({ paths: {
          '/api/public/v1/sessions/{id}/payments/intent': { post: {
            operationId: 'createRespondentPaymentIntent',
            requestBody: { content: { 'application/json': { schema: { properties: { values: expect.any(Object) }, additionalProperties: false } } } },
            responses: { 200: { content: { 'application/json': { schema: { properties: { paymentIntentId: expect.any(Object),
              client: expect.any(Object), expiresAt: expect.any(Object) } } } } }, 409: expect.any(Object) },
          } },
          '/api/public/v1/sessions/{id}/submit': { post: {
            requestBody: { content: { 'application/json': { schema: { properties: { paymentIntentId: expect.any(Object) } } } } },
            responses: { 402: expect.any(Object) },
          } },
        } })

        await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, provider])
        expect((await call({ values: { quantity: 2 } })).status).toBe(503)
      } finally { release(); await kernel.stop() }
    })
  })
