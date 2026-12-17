import { v } from '@oxog/vld'
import { standardFunctions } from '@wrongform/engine'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, paymentFieldPropsSchema, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentPaymentQuoteRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeFormRows } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('quotes a published payment from the authorized respondent path and values',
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
          mode: 'authorize', description: { tr: 'Başvuru ücreti' } },
      }
      const publication = { ...base, settings: { ...base.settings, mode: 'wizard' }, pages: [
        { id: 'pg_01', children: ['nd_01', 'nd_02'], next: [{ when: 'true', goto: 'pg_03' }] },
        { id: 'pg_02', children: ['nd_03', 'nd_07'] },
        { id: 'pg_03', children: ['nd_04', 'nd_05', 'nd_06'] },
      ], nodes: {
        nd_01: { ...field, id: 'nd_01', type: 'core-fields/number', key: 'quantity' },
        nd_02: { ...field, id: 'nd_02', type: 'core-fields/number', key: 'discount', logic: { visible: 'false' } },
        nd_03: { ...pay, id: 'nd_03', key: 'skipped_payment' },
        nd_04: { ...pay, id: 'nd_04', key: 'fee' },
        nd_05: { ...pay, id: 'nd_05', key: 'disabled_payment', logic: { enabled: 'false' } },
        nd_06: { ...pay, id: 'nd_06', key: 'second_payment', logic: { visible: 'quantity > 3' } },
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
      await publish(nextVersion)
      const current = await start(nextVersion)
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      const unreachable = async (): Promise<never> => { throw new Error('A quote must not call the payment provider') }
      const providerDef = { name: 'fixture', configSchema: v.strictObject({}), currencies: ['TRY'],
        createIntent: unreachable, getIntent: unreachable, handleWebhook: unreachable, refund: unreachable, runtimeComponent: 'payment' }
      kernel.registries.paymentProviders.registerForReload(provider, providerDef)
      const number = { name: 'number', kind: 'field', version: 1, exprType: 'number', propsSchema: v.strictObject({}),
        valueSchema: () => v.number() }
      kernel.registries.fields.registerForReload('core-fields', number)
      const payment = { name: 'payment', kind: 'field', version: 1, exprType: 'null', propsSchema: paymentFieldPropsSchema,
        expressions: { amount: 'money' }, valueSchema: () => v.null() }
      kernel.registries.fields.registerForReload(provider, payment)
      for (const fn of standardFunctions) {
        const contribution = { ...fn, callName: fn.name }
        kernel.registries.functions.registerForReload('core-functions', contribution)
      }

      try {
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests },
          rateLimiter: createRateLimiter(database, { secret: new Uint8Array(32).fill(17) }),
          routes: [createRespondentPaymentQuoteRoute({ database, kernel: { ...kernel, isCurrentPlugin: id => Object.hasOwn(pluginLock, id) } })],
        })
        const call = (body: object, bearer: string | null = original.token, sessionId = original.session.id) =>
          app.fetch(new Request('https://forms.example.test/api/public/v1/sessions/' + sessionId + '/payments/quote', {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) },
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
        await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [tenantId, provider])
        expect((await call({ values: { quantity: 2 } })).status).toBe(503)
      } finally { await kernel.stop() }
    })
  })
