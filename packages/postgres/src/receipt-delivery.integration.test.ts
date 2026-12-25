import { v } from '@oxog/vld'
import { createIdentitySessions, createRegistryCatalog, createWrongformKernel, emptySchema, EventCatalog, EventConsumers, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { WrongformKernelOptions } from '@wrongform/kernel'
import {
  createFormEmailRenderer, createHttpApp, createSessionAuthenticator, createSubmissionNotificationsRoute, createSubmissionWriter,
  identifyAccessLink, registerSubmissionReceiptDelivery, startRespondentSession,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('sends one receipt from the original publication and includes answers only at the verified destination', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 71)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query("UPDATE core.tenants SET name = 'Yıldız & Oğlu', settings = $2::jsonb WHERE id = $1", [tenantId, {
      locale: 'tr', branding: { primary: '#3224cc' },
    }])
    await pool.query("UPDATE core.forms SET title = 'Ekip talebi' WHERE tenant_id = $1 AND id = $2", [tenantId, formId])
    const base = emptySchema('tr')
    const fields = [
      { key: 'output_email', type: 'email', label: { tr: 'E-posta' }, sensitive: true },
      { key: 'note', type: 'text', label: { tr: 'Not' }, sensitive: false },
      { key: 'private_note', type: 'text', label: { tr: 'Özel not' }, sensitive: true },
      { key: 'inner_score', type: 'score', label: { tr: 'İç puan' }, sensitive: false },
    ].map(field => ({ ...field, id: newId('nd'), kind: 'field', type: 'core-fields/' + field.type, typeVersion: 1, props: {}, layout: { span: 12 } }))
    async function publish(version: number, enabled: boolean) {
      const versionId = newId('fv')
      const schema = {
        ...base,
        settings: { ...base.settings, notifications: { respondentReceipt: { enabled, emailKey: 'output_email', includeAnswers: true, includePdf: false } } },
        pages: base.pages.map(page => ({ ...page, children: fields.map(field => field.id) })),
        nodes: Object.fromEntries(fields.map(field => [field.id, field])),
      }
      await pool.query(`
        INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6,'{}',0,'fixture')
      `, [versionId, tenantId, formId, version, schema, 'published-' + version])
      await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
      return versionId
    }

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const hidden = { name: 'score', version: 1, kind: 'field', propsSchema: v.strictObject({}), designOnly: () => true }
      kernel.registries.fields.registerForReload('core-fields', hidden)
      const { consumers, outbox } = kernel.events
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [createSubmissionNotificationsRoute(kernel)],
      })
      const notifications = (id: string) => app.fetch(new Request(
        `https://forms.example.test/api/v1/submissions/${id}/notifications`, { headers: { cookie } },
      ))
      const notify = { send: vi.fn<NonNullable<WrongformKernelOptions['platformNotify']>['send']>(async () => ({ providerId: 'fixture' })) }
      const consumer = registerSubmissionReceiptDelivery({ consumers, registries: kernel.registries, masterKey, render: await createFormEmailRenderer(),
        send: async (_, message) => { await notify.send(message) } })
      const processor = new EventProcessor(outbox ?? expect.unreachable('Expected an outbox'), consumers)
      const write = createSubmissionWriter(kernel, masterKey)
      async function submit(versionId: string, address: string, verifiedEmail?: string) {
        const now = new Date()
        const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
          ?? expect.unreachable('Expected the published form link')
        const session = await startRespondentSession({ database, location, expectedVersionId: versionId, now, requestedLocale: 'tr', acceptLanguage: null })
        if (session.kind !== 'started') return expect.unreachable('Expected a started session')
        const verified = verifiedEmail ? { email: verifiedEmail } : {}
        await pool.query('UPDATE core.respondent_sessions SET verified = $3::jsonb WHERE tenant_id = $1 AND id = $2',
          [tenantId, session.session.id, verified])
        const { id } = await kernel.requests.run({
          tenantId, actor: { kind: 'respondent', id: session.session.id }, requestId: newId('req'), locale: 'tr', now,
          permissions: { tenant: new Set(), workspaces: new Map() },
        }, () => database.withTenant(tenantId, tx => write(tx, { ...session, verified }, {
          values: { output_email: address, note: 'Teslim edilebilir not', private_note: 'Gizli yanıt', inner_score: 7421 }, elapsedMs: 2000, now,
        })))
        const [event] = await pool.query(`
          SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.created' AND payload->'subject'->>'id' = $2
        `, [tenantId, id])
        return { id, event: event?.payload ?? expect.unreachable('Expected the committed submission event') }
      }

      const firstVersion = await publish(1, true)
      const firstEvent = await submit(firstVersion, 'verified@example.test', 'VERIFIED@example.test')
      const secondEvent = await submit(firstVersion, 'alternate@example.test', 'verified@example.test')
      expect(JSON.stringify(firstEvent.event)).not.toContain('verified@example.test')
      expect(JSON.stringify(secondEvent.event)).not.toContain('alternate@example.test')
      await pool.query(`UPDATE core.submissions SET "values" = jsonb_set("values", '{output_email}', '"changed@example.test"', true)
        WHERE tenant_id = $1 AND id = $2`, [tenantId, secondEvent.id])
      const secondVersion = await publish(2, false)
      const disabledEvent = await submit(secondVersion, 'disabled@example.test')
      expect(await (await notifications(firstEvent.id)).json()).toEqual({ receipt: 'queued', team: [] })
      expect(await processor.consume(consumer.id, firstEvent.event)).toBe('consumed')
      expect(await processor.consume(consumer.id, firstEvent.event)).toBe('duplicate')
      expect(await processor.consume(consumer.id, secondEvent.event)).toBe('consumed')
      expect(await processor.consume(consumer.id, disabledEvent.event)).toBe('consumed')
      expect(await (await notifications(firstEvent.id)).json()).toEqual({ receipt: 'sent', team: [] })
      expect(await (await notifications(secondEvent.id)).json()).toEqual({ receipt: 'sent', team: [] })
      expect(await (await notifications(disabledEvent.id)).json()).toEqual({ receipt: null, team: [] })
      expect(notify.send).toHaveBeenCalledTimes(2)
      await expect(pool.query(`SELECT subject_id FROM core.audit_log WHERE tenant_id = $1
        AND action = 'submission.sensitive_read' ORDER BY seq`, [tenantId])).resolves.toEqual([
        { subject_id: firstEvent.id }, { subject_id: secondEvent.id },
      ])
      const first = notify.send.mock.calls[0]?.[0]
      const second = notify.send.mock.calls[1]?.[0]
      expect(first).toMatchObject({ to: 'verified@example.test', locale: 'tr', template: 'form-receipt',
        content: { subject: 'Ekip talebi · Yanıtınız alındı' } })
      expect(first?.content?.html).toContain('Yıldız &amp; Oğlu')
      expect(first?.content?.html).toContain('border-top:4px solid #3224cc')
      expect(first?.content?.text).toContain('Not: Teslim edilebilir not')
      expect(first?.content?.text).not.toContain('Gizli yanıt')
      expect(first?.content?.text).not.toMatch(/İç puan|7421/u)
      expect(second).toMatchObject({ to: 'alternate@example.test', locale: 'tr' })
      expect(second?.content?.text).not.toContain('Teslim edilebilir not')
      await pool.query('UPDATE core.submissions SET anonymized_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, secondEvent.id])
      await expect(pool.query('SELECT receipt_recipient, receipt_recipient_key_version FROM core.submissions WHERE tenant_id = $1 AND id = $2',
        [tenantId, secondEvent.id])).resolves.toEqual([{ receipt_recipient: null, receipt_recipient_key_version: null }])
      expect(await pool.query('SELECT event_id FROM core.event_consumptions WHERE tenant_id = $1 AND consumer = $2', [tenantId, consumer.id]))
        .toHaveLength(3)
    } finally { await kernel.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses primary delivery settings and audit for a protected receipt from an assigned database', async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: assigned }) => {
      await runCoreMigrations(source)
      await runCoreMigrations(assigned)
      const [tenantId, workspaceId, formId, versionId, submissionId] = [newId('tnt'), newId('ws'), newId('frm'), newId('fv'), newId('sub')]
      for (const [pool, brand] of [[source, 'Current receipt brand'], [assigned, 'Retained receipt brand']] as const) {
        await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-receipts','Assigned receipts','{}')")
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-receipts',$2,'assigned-receipts','active')", [tenantId, brand])
        await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Receipt workspace')", [workspaceId, tenantId])
      }
      const blank = emptySchema('en')
      const schema = { ...blank, settings: { ...blank.settings, notifications: { respondentReceipt: {
        enabled: true, includeAnswers: false, includePdf: false,
      } } } }
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-receipt','Receipt form','published',$4::jsonb,'fixture')`, [formId, tenantId, workspaceId, schema])
      await assigned.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')`, [versionId, tenantId, formId, schema])
      const masterKey = Buffer.alloc(32, 75)
      const email = 'receipt-fixture@example.test'
      const keyring = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const sealed = keyring.encrypt({ tenantId, owner: 'core-receipt-contact', name: submissionId }, email)
      await assigned.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta,receipt_recipient,receipt_recipient_key_version)
        VALUES ($1,$2,$3,$4,1,'{}','{}',$5,$6)`, [submissionId, tenantId, formId, versionId, sealed.ciphertext, sealed.keyVersion])
      const outbox = new Outbox(identityDatabase(assigned), new EventCatalog())
      const consumers = new EventConsumers()
      const delivered: { to: unknown, tenantName: unknown }[] = []
      const delivery = registerSubmissionReceiptDelivery({ consumers, registries: createRegistryCatalog(() => new Set()), masterKey, render: await createFormEmailRenderer(),
        async send({ transaction }, message) {
          const [tenant] = await transaction.query('SELECT name FROM core.tenants WHERE id = $1', [tenantId])
          expect(message.content?.text).toContain('Current receipt brand')
          delivered.push({ to: message.to, tenantName: tenant?.name })
        },
      })
      const processor = new EventProcessor(outbox, consumers, undefined, identityDatabase(source))
      const emit = () => outbox.transaction({ tenantId, actor: { kind: 'system' }, requestId: 'assigned-receipt', now: new Date() }, tx =>
        tx.emit('submission.created', { formId, versionId, number: 1, values: {}, meta: {} }, { subject: { type: 'submission', id: submissionId } }))
      const event = await emit()
      expect(await processor.consume(delivery.id, event)).toBe('consumed')
      expect(await processor.consume(delivery.id, event)).toBe('duplicate')
      expect(delivered).toEqual([{ to: email, tenantName: 'Current receipt brand' }])
      const audits = (pool: typeof source) => pool.query(`SELECT action FROM core.audit_log
        WHERE tenant_id = $1 AND subject_id = $2 AND action = 'submission.sensitive_read'`, [tenantId, submissionId])
      expect(await audits(source)).toEqual([{ action: 'submission.sensitive_read' }])
      expect(await audits(assigned)).toEqual([])
      const outcomes = () => assigned.query("SELECT payload #>> '{data,outcome}' AS outcome FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_receipt_completed'", [tenantId])
      expect(await outcomes()).toEqual([{ outcome: 'sent' }])
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
      expect(await processor.consume(delivery.id, await emit())).toBe('consumed')
      expect(delivered).toHaveLength(1)
      expect(await outcomes()).toEqual([{ outcome: 'sent' }])
    })
  })
}, 25_000)
