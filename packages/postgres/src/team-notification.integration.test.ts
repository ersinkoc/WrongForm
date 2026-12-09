import { createIdentitySessions, createWrongformKernel, emptySchema, EventCatalog, EventConsumers, EventProcessor, newId, Outbox, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import type { WrongformKernelOptions } from '@wrongform/kernel'
import {
  createFormEmailRenderer, createHttpApp, createSessionAuthenticator, createSubmissionNotificationsRoute, createSubmissionWriter,
  identifyAccessLink, registerTeamNotificationDelivery, startRespondentSession,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('deduplicates team recipients and retries only the failing encrypted delivery', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 72)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const [existing] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    const userId = existing?.user_id
    if (typeof userId !== 'string') expect.unreachable('Expected the editor membership')
    await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const base = emptySchema('tr')
    const note = newId('nd')
    const versionId = newId('fv')
    const schema = {
      ...base,
      settings: { ...base.settings, notifications: { team: {
        recipients: [{ email: 'EDITOR@example.test' }, { email: 'guest@example.test' }, { userId }, { roleKey: 'editor' }], includeAnswers: true,
      } } },
      pages: base.pages.map(page => ({ ...page, children: [note] })),
      nodes: { [note]: {
        id: note, kind: 'field', type: 'core-fields/text', key: 'note', typeVersion: 1, props: {}, layout: { span: 12 }, label: { tr: 'Not' },
      } },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,'fixture')
    `, [versionId, tenantId, formId, schema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' })
      ?? expect.unreachable('Expected the published form link')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      let failed = false
      const notify = { send: vi.fn<NonNullable<WrongformKernelOptions['platformNotify']>['send']>(async message => {
        if (message.to === 'guest@example.test' && !failed) {
          failed = true
          throw new Error('Temporary SMTP failure')
        }
        return { providerId: 'fixture' }
      }) }
      const { outbox, consumers } = kernel.events
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [createSubmissionNotificationsRoute(kernel)],
      })
      const summary = (submission: string) => app.fetch(new Request(
        `https://forms.example.test/api/v1/submissions/${submission}/notifications`, { headers: { cookie } },
      ))
      const { plan, deliver } = registerTeamNotificationDelivery({
        consumers, secretKeys, render: await createFormEmailRenderer(), publicUrl: 'https://forms.example.test',
        send: async (_, message) => { await notify.send(message) },
      })
      const processor = new EventProcessor(outbox ?? expect.unreachable('Expected an outbox'), consumers)
      const write = createSubmissionWriter(kernel, masterKey)
      async function submit() {
        const now = new Date()
        const respondent = await startRespondentSession({ database, location, expectedVersionId: versionId, now, requestedLocale: 'tr', acceptLanguage: null })
        if (respondent.kind !== 'started') return expect.unreachable('Expected a started session')
        const { id } = await kernel.requests.run({
          tenantId, actor: { kind: 'respondent', id: respondent.session.id }, requestId: newId('req'), locale: 'tr', now,
          permissions: { tenant: new Set(), workspaces: new Map() },
        }, () => database.withTenant(tenantId, tx => write(tx, { ...respondent, verified: {} }, {
          values: { note: 'Yalnız ekip üyesine göster' }, elapsedMs: 2000, now,
        })))
        const [event] = await pool.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.created' AND payload->'subject'->>'id' = $2", [tenantId, id])
        return { id, event: event?.payload ?? expect.unreachable('Expected the submission event') }
      }

      const deliveryEvents = (id: string) => pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_team_requested' AND payload->'subject'->>'id' = $2 ORDER BY id
      `, [tenantId, id])
      const first = await submit()
      expect(await processor.consume(plan.id, first.event)).toBe('consumed')
      expect(await processor.consume(plan.id, first.event)).toBe('duplicate')
      const events = await deliveryEvents(first.id)
      expect(events).toHaveLength(2)
      expect(JSON.stringify(events)).not.toContain('@example.test')
      expect(await (await summary(first.id)).json()).toEqual({ receipt: null, team: [{ status: 'queued', count: 2 }] })
      const attempts = await Promise.allSettled(events.map(event => processor.consume(deliver.id, event.payload)))
      const [retry] = events.filter((_event, index) => attempts[index]?.status === 'rejected')
      expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1)
      expect(await processor.consume(deliver.id, retry?.payload)).toBe('consumed')
      expect(await processor.consume(deliver.id, retry?.payload)).toBe('duplicate')
      const memberCalls = notify.send.mock.calls.flatMap(([message]) => message.to === 'editor@example.test' ? [message] : [])
      const guestCalls = notify.send.mock.calls.flatMap(([message]) => message.to === 'guest@example.test' ? [message] : [])
      expect(memberCalls).toHaveLength(1)
      expect(memberCalls[0]?.content?.text).toContain('Yalnız ekip üyesine göster')
      expect(guestCalls).toHaveLength(2)
      expect(guestCalls[0]?.content?.text).not.toContain('Yalnız ekip üyesine göster')
      expect(guestCalls[1]?.content?.text).toContain(`https://forms.example.test/admin/forms/${formId}/submissions`)
      expect(await (await summary(first.id)).json()).toEqual({ receipt: null, team: [{ status: 'sent', count: 2 }] })
      expect((await summary(newId('sub'))).status).toBe(404)

      const second = await submit()
      expect(await processor.consume(plan.id, second.event)).toBe('consumed')
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      for (const event of await deliveryEvents(second.id)) expect(await processor.consume(deliver.id, event.payload)).toBe('consumed')
      expect((await summary(second.id)).status).toBe(403)
      expect(notify.send.mock.calls.filter(([message]) => message.to === 'editor@example.test')).toHaveLength(1)
      expect(await pool.query(`
        SELECT payload->'data'->>'outcome' AS outcome FROM core.outbox
        WHERE tenant_id = $1 AND type = 'core.notify_team_completed' AND payload->'subject'->>'id' = $2 ORDER BY outcome
      `, [tenantId, second.id])).toEqual([{ outcome: 'sent' }, { outcome: 'skipped' }])
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect(await (await summary(second.id)).json()).toEqual({ receipt: null, team: [{ status: 'sent', count: 1 }, { status: 'skipped', count: 1 }] })
    } finally { await kernel.stop() }
  })
}, 25_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses current primary membership and branding for team mail from an assigned database', async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await runCoreMigrations(source)
    const { database: primary, tenantId, roleId } = await seedRealtimeForm(source, Buffer.alloc(32, 73))
    const [existing] = await source.query(`SELECT m.user_id AS "userId", u.email::text AS email, w.id AS "workspaceId"
      FROM core.memberships m JOIN core.users u ON u.id = m.user_id JOIN core.workspaces w ON w.tenant_id = m.tenant_id
      WHERE m.tenant_id = $1 AND m.role_id = $2`, [tenantId, roleId])
    const { userId, email, workspaceId } = existing ?? expect.unreachable('Expected the primary workspace and owner')
    if (typeof userId !== 'string' || typeof email !== 'string' || typeof workspaceId !== 'string') expect.unreachable('Expected the member identity')
    const removed = newId('usr')
    await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await source.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Former recipient','former@example.test')", [removed])
    await source.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, removed, roleId])
    await source.query("UPDATE core.tenants SET name = 'Current organization' WHERE id = $1", [tenantId])

    await withTestDatabase(async ({ pool: assigned }) => {
      await runCoreMigrations(assigned)
      await assigned.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-mail','Assigned mail','{}')")
      await assigned.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-mail','Retained organization','assigned-mail','active')", [tenantId])
      await assigned.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Mail workspace')", [workspaceId, tenantId])
      const [formId, versionId, submissionId] = [newId('frm'), newId('fv'), newId('sub')]
      const blank = emptySchema('en')
      const form = { ...blank, settings: { ...blank.settings, notifications: { team: {
        recipients: [{ userId }, { userId: removed }], includeAnswers: false,
      } } } }
      await assigned.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-team-mail','Team mail form','published',$4::jsonb,$5)`, [formId, tenantId, workspaceId, form, userId])
      await assigned.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
        VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,$5)`, [versionId, tenantId, formId, form, userId])
      await assigned.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
        VALUES ($1,$2,$3,$4,1,'{}','{}')`, [submissionId, tenantId, formId, versionId])
      const outbox = new Outbox(identityDatabase(assigned), new EventCatalog())
      const consumers = new EventConsumers()
      const delivered: { to: unknown, tenantName: unknown }[] = []
      const { plan, deliver } = registerTeamNotificationDelivery({ consumers, secretKeys: new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 74) }]),
        render: await createFormEmailRenderer(), publicUrl: 'https://forms.example.test', async send({ transaction }, message) {
          const [tenant] = await transaction.query('SELECT name FROM core.tenants WHERE id = $1', [tenantId])
          expect(message.content?.text).toContain('Current organization')
          delivered.push({ to: message.to, tenantName: tenant?.name })
        },
      })
      const processor = new EventProcessor(outbox, consumers, undefined, primary)
      const emit = () => outbox.transaction({ tenantId, actor: { kind: 'system' }, requestId: 'assigned-team-mail', now: new Date() }, tx =>
        tx.emit('submission.created', { formId, versionId, number: 1, values: {}, meta: {} }, { subject: { type: 'submission', id: submissionId } }))
      expect(await processor.consume(plan.id, await emit())).toBe('consumed')
      const queued = () => assigned.query("SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_team_requested'", [tenantId])
      const events = await queued()
      expect(events).toHaveLength(2)
      expect(JSON.stringify(events)).not.toContain('@example.test')
      await source.query("UPDATE core.memberships SET status = 'removed' WHERE tenant_id = $1 AND user_id = $2", [tenantId, removed])
      for (const event of events) {
        expect(await processor.consume(deliver.id, event.payload)).toBe('consumed')
        expect(await processor.consume(deliver.id, event.payload)).toBe('duplicate')
      }
      expect(delivered).toEqual([{ to: email, tenantName: 'Current organization' }])
      expect(await assigned.query(`SELECT payload #>> '{data,outcome}' AS outcome FROM core.outbox
        WHERE tenant_id = $1 AND type = 'core.notify_team_completed' ORDER BY outcome`, [tenantId]))
        .toEqual([{ outcome: 'sent' }, { outcome: 'skipped' }])
      expect(await source.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_team_completed'", [tenantId])).toEqual([])
      await source.query('UPDATE core.workspaces SET archived_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, workspaceId])
      expect(await processor.consume(plan.id, await emit())).toBe('consumed')
      expect(await queued()).toHaveLength(2)
    })
  })
}, 25_000)
