import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, dashboardReportRecipientsSchema, dashboardReportScheduleStateSchema, emptySchema, EventProcessor, newId,
  runMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createDashboardReportDispatcher, createDashboardRoutes, createFormEmailRenderer, createHttpApp, createSessionAuthenticator, prepareDashboardReportPdf, registerDashboardReportDelivery, renderDashboardReportPdf, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://dashboards.example.test'
const route = '/api/v1/dashboards'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const analytics = { id: 'analytics', version: '0.1.0', dependsOn: {} }
const definition = { name: 'Monthly report', visibility: { kind: 'private' }, widgets: [], layout: [] }
const widgetDefinition = (formId: string) => ({
  widgets: [{ id: 'total', type: 'analytics/count', config: { formId, metric: 'submissions' } }],
  layout: [{ widgetId: 'total', x: 0, y: 0, w: 4, h: 2 }],
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces dashboard management and sharing for every default role in two organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: analytics, packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)) }] })
    const database = identityDatabase(pool, ['jobs'])
    const key = Buffer.alloc(32, 71)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('dashboard-test','Test','{}')")
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
        VALUES ('analytics','0.1.0','core','{}','installed','dashboard-fixture'),
          ('pdf-chromium','0.1.0','core','{}','installed','dashboard-fixture')`)
      kernel.registries.dashboardWidgets.registerForReload('analytics', { name: 'count', icon: 'chart', label: { en: 'Count' },
        defaultSize: { w: 4, h: 2 }, configSchema: v.strictObject({ formId: v.string(), metric: v.literal('submissions') }),
        async query(input, context) {
          const { formId, metric } = v.strictObject({ formId: v.string(), metric: v.literal('submissions') }).parse(input)
          const { totals, title, from, to } = await context.formMetrics(formId)
          return { kind: 'metric', metric, title, value: totals[metric], from, to }
        } })
      for (const [name, kind] of [['trend', 'series'], ['funnel', 'funnel']] as const) {
        const configSchema = v.strictObject({ formId: v.string() })
        kernel.registries.dashboardWidgets.registerForReload('analytics', {
          name, icon: 'chart', label: { en: name }, defaultSize: { w: 6, h: 4 }, configSchema,
          async query(input, context) {
            const { formId } = configSchema.parse(input)
            const { title, from, to, totals, days } = await context.formMetrics(formId)
            return kind === 'funnel' ? { kind, title, from, to, totals }
              : { kind, title, from, to, metric: 'submissions', points: days.map(day => ({ day: day.day, value: day.submissions })) }
          },
        })
      }
      let onPdf: ((html: string) => Promise<void>) | undefined
      kernel.registries.pdfRenderers.registerForReload('pdf-chromium', {
        name: 'chromium', configSchema: v.strictObject({}), async render(input) {
          expect(kernel.requests.require().actor?.kind).toBe('user')
          expect(input.html).toContain('Monthly report')
          await onPdf?.(input.html)
          return Buffer.from('%PDF-1.7')
        },
      })
      const reportKernel = { ...kernel, isCurrentPlugin: (id: string, candidate: string) =>
        (id === 'analytics' || id === 'pdf-chromium') && candidate === 'dashboard-fixture' }
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey: key })
      const clock = new PostgresJobQueue('postgres://fixture:fixture@127.0.0.1:1/fixture', () => {})
      const delivery = { clock, available: true }
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createDashboardRoutes(reportKernel,
          undefined, undefined, delivery),
      })
      async function actor(tenantId: string, roleId: string, handle: string) {
        const id = newId('usr')
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, handle, handle + '@example.test'])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), tenantId, id, roleId])
        const session = await sessions.issue(id, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return (path = route, method = 'GET', body?: object, headers?: Record<string, string>) => app.fetch(new Request(origin + path, {
          method, headers: { cookie, origin, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }),
        }))
      }
      async function organization(slug: string) {
        const tenantId = newId('tnt')
        const workspaceId = newId('ws')
        await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,$2,$2,'active','dashboard-test')", [tenantId, slug])
        await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Reports')", [workspaceId, tenantId])
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'analytics',true),($1,'pdf-chromium',true)", [tenantId])
        const members = new Map<string, Awaited<ReturnType<typeof actor>>>()
        const ids = new Map<string, string>()
        for (const role of roles) {
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, role, systemRolePermissions[role]])
          members.set(role, await actor(tenantId, roleId, slug + '-' + role))
          ids.set(role, roleId)
        }
        const formId = newId('frm')
        const version = newId('fv')
        const author = newId('usr')
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [author, 'Form author', slug + '-author@example.test'])
        await pool.query(`
          INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'Support form','support','published',$4,$5)
        `, [formId, tenantId, workspaceId, emptySchema('en'), author])
        await pool.query(`
          INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4,'fixture','{}',0,$5)
        `, [version, tenantId, formId, emptySchema('en'), author])
        await pool.query(`
          INSERT INTO plugin_analytics.daily_form (tenant_id,day,form_id,form_version_id,locale,device,views,starts,submissions)
          VALUES ($1,(now() AT TIME ZONE 'UTC')::date - 1,$2,$3,'en','desktop',14,8,7),
            ($1,(now() AT TIME ZONE 'UTC')::date,$2,$3,'en','desktop',60,50,40)
        `, [tenantId, formId, version])
        return { tenantId, workspaceId, formId, members, ids }
      }
      const teams = [await organization('first'), await organization('second')] as const
      const [first, second] = teams
      const anotherOwner = await actor(first.tenantId, first.ids.get('owner') ?? expect.unreachable(), 'another-owner')
      const identity = v.object({ id: v.string() })
      const page = v.object({ items: v.array(identity), nextCursor: v.string().nullable() })
      const getId = async (response: Response) => identity.parse(await response.json()).id
      const getTag = (response: Response) => response.headers.get('etag') ?? expect.unreachable('Expected the dashboard ETag')
      expect((await app.fetch(new Request(origin + route))).status).toBe(401)
      const options = route + '/options?kind='
      const created = new Map<string, string>()
      for (const [current, foreign] of [[first, second], [second, first]] as const) {
        const owner = current.members.get('owner') ?? expect.unreachable()
        const configured = widgetDefinition(current.formId)
        const creation = await owner(route, 'POST', { ...definition, workspaceId: current.workspaceId, ...configured })
        expect(creation.status, await creation.clone().text()).toBe(201)
        const id = await getId(creation)
        created.set(current.tenantId, id)
        const path = route + '/' + id
        const shared = { ...definition, workspaceId: current.workspaceId, ...configured, visibility: { kind: 'roles', roleKeys: ['admin'] } }
        const updated = await owner(path, 'PATCH', shared, { 'If-Match': getTag(creation) })
        expect(updated.status).toBe(200)
        for (const [role, member] of current.members) {
          const manages = role === 'owner' || role === 'admin'
          expect((await member()).status).toBe(manages ? 200 : 403)
          const workspaces = await member(options + 'workspaces')
          expect(workspaces.status).toBe(manages ? 200 : 403)
          if (manages) {
            expect(page.parse(await workspaces.json()).items).toEqual([{ id: current.workspaceId }])
            const roles = page.parse(await (await member(options + 'roles&limit=2')).json())
            expect(roles.items.map(item => item.id)).toEqual(['admin', 'editor'])
            expect(roles.nextCursor).toBeTruthy()
            const next = page.parse(await (await member(options + 'roles&cursor=' + roles.nextCursor)).json())
            expect(next.items.map(item => item.id)).toEqual(['owner', 'reviewer', 'viewer'])
          }
          expect((await member(path)).status).toBe(manages ? 200 : 403)
          expect((await member(path + '/schedule')).status).toBe(role === 'owner' ? 200 : 403)
          expect((await member(path + '/schedule/recipients?kind=user')).status).toBe(role === 'owner' ? 200 : 403)
          const metric = await member(path + '/widgets/total')
          expect(metric.status).toBe(manages ? 200 : 403)
          if (manages) expect(await metric.json()).toMatchObject({ kind: 'metric', title: 'Support form', value: 7 })
          expect((await member(route, 'POST', definition)).status).toBe(manages ? 201 : 403)
          expect((await member(path, 'PATCH', shared, { 'If-Match': getTag(updated) })).status).toBe(role === 'owner' ? 200 : 403)
        }
        expect((await (foreign.members.get('owner') ?? expect.unreachable())(path)).status).toBe(404)
        expect((await (foreign.members.get('owner') ?? expect.unreachable())(path + '/widgets/total')).status).toBe(404)
      }
      const owner = first.members.get('owner') ?? expect.unreachable()
      const admin = first.members.get('admin') ?? expect.unreachable()
      const roleRestricted = route + '/' + created.get(first.tenantId)
      expect((await anotherOwner(roleRestricted)).status).toBe(404)
      expect(page.parse(await (await anotherOwner()).json()).items).toEqual([])

      const replayKey = { 'Idempotency-Key': 'first-private-dashboard' }
      const [privateOne, privateRetry] = await Promise.all([owner(route, 'POST', definition, replayKey), owner(route, 'POST', definition, replayKey)])
      expect(privateOne.status).toBe(201)
      const privateId = await getId(privateOne)
      expect(await getId(privateRetry)).toBe(privateId)
      expect((await owner(route, 'POST', { ...definition, name: 'Different' }, replayKey)).status).toBe(409)
      const privatePath = route + '/' + privateId
      expect((await admin(privatePath)).status).toBe(404)
      const firstPage = page.parse(await (await owner(route + '?limit=1')).json())
      expect(firstPage.items.map(item => item.id)).toHaveLength(1)
      expect(firstPage.nextCursor).toBeTruthy()
      expect(page.parse(await (await owner(route + '?limit=1&cursor=' + firstPage.nextCursor)).json()).items[0]?.id).not.toBe(firstPage.items[0]?.id)

      const tag = { 'If-Match': getTag(privateOne) }
      const shared = { ...definition, visibility: { kind: 'tenant' } }
      const edits = await Promise.all([owner(privatePath, 'PATCH', shared, tag), owner(privatePath, 'PATCH', shared, tag)])
      expect(edits.map(response => response.status).sort()).toEqual([200, 409])
      expect((await admin(privatePath)).status).toBe(200)
      expect((await anotherOwner(privatePath)).status).toBe(200)
      expect((await owner(route, 'POST', { ...definition, ...widgetDefinition(first.formId), widgets: [
        { id: 'total', type: 'analytics/count', config: { metric: 'unknown' } },
      ] })).status).toBe(422)
      expect((await owner(route, 'POST', { ...definition, workspaceId: second.workspaceId })).status).toBe(422)
      expect((await owner(route, 'POST', { ...definition, visibility: { kind: 'roles', roleKeys: ['missing'] } })).status).toBe(422)
      const metricPath = roleRestricted + '/widgets/total'
      expect((await anotherOwner(metricPath)).status).toBe(404)
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'analytics:read') WHERE tenant_id = $1 AND key = 'admin'", [first.tenantId])
      expect((await admin(roleRestricted)).status).toBe(200)
      expect((await admin(metricPath)).status).toBe(404)
      const foreignSource = await owner(route, 'POST', { ...definition, ...widgetDefinition(second.formId) })
      expect(foreignSource.status).toBe(201)
      expect((await owner(route + '/' + await getId(foreignSource) + '/widgets/total')).status).toBe(404)
      const missingWidget = roleRestricted + '/widgets/unknown'
      expect((await owner(missingWidget)).status).toBe(404)
      const chartDefinition = {
        ...definition, visibility: { kind: 'tenant' }, workspaceId: first.workspaceId,
        widgets: ['trend', 'funnel'].map(type => ({ id: type, type: 'analytics/' + type, config: { formId: first.formId } })),
        layout: [{ widgetId: 'trend', x: 0, y: 0, w: 6, h: 4 }, { widgetId: 'funnel', x: 6, y: 0, w: 6, h: 4 }],
      }
      const chart = await owner(route, 'POST', chartDefinition)
      expect(chart.status).toBe(201)
      const chartPath = route + '/' + await getId(chart) + '/widgets/'
      const series = await owner(chartPath + 'trend')
      expect(series.status).toBe(200)
      const { points } = v.object({ points: v.array(v.object({ day: v.string(), value: v.number() })) }).parse(await series.json())
      expect(points).toHaveLength(30)
      expect(points.map(point => point.value)).toEqual([...Array(29).fill(0), 7])
      expect(Date.parse(points.at(-1)?.day ?? '') - Date.parse(points[0]?.day ?? '')).toBe(29 * 86_400_000)
      const funnel = await owner(chartPath + 'funnel')
      expect(funnel.status).toBe(200)
      expect(await funnel.json()).toMatchObject({ kind: 'funnel', totals: { views: 14, starts: 8, submissions: 7 } })
      expect((await admin(chartPath + 'trend')).status).toBe(404)
      expect((await admin(chartPath + 'funnel')).status).toBe(404)
      const separateWorkspace = newId('ws')
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Elsewhere')", [separateWorkspace, first.tenantId])
      const mismatchedScope = await owner(route, 'POST', { ...definition, workspaceId: separateWorkspace, ...widgetDefinition(first.formId) })
      expect(mismatchedScope.status).toBe(201)
      expect((await owner(route + '/' + await getId(mismatchedScope) + '/widgets/total')).status).toBe(404)

      const schedulePath = roleRestricted + '/schedule'
      const draft = await owner(schedulePath)
      expect(draft.status).toBe(200)
      expect(dashboardReportScheduleStateSchema.parse(await draft.json())).toEqual({ schedule: null, nextAt: null, available: true })
      const administrators = await owner(schedulePath + '/recipients?kind=role&q=adm')
      expect(administrators.status).toBe(200)
      expect(dashboardReportRecipientsSchema.parse(await administrators.json()).items).toEqual([{ id: 'admin', name: 'admin' }])
      const invitedTargets = await owner(schedulePath + '/recipients?kind=user&limit=1&q=first-admin')
      const recipient = dashboardReportRecipientsSchema.parse(await invitedTargets.json()).items[0] ?? expect.unreachable('Expected a dashboard viewer')
      const reportId = created.get(first.tenantId) ?? expect.unreachable('Expected the shared dashboard')
      const foreignReportId = created.get(second.tenantId) ?? expect.unreachable('Expected the foreign dashboard')
      const [ownerRow] = await pool.query("SELECT id FROM core.users WHERE email = 'first-owner@example.test'")
      const ownerId = identity.parse(ownerRow).id
      const signal = new AbortController().signal
      function prepare(dashboardId: string, userId: string) {
        return database.withTenant(first.tenantId, tx => prepareDashboardReportPdf(reportKernel, tx, tx, {
          tenantId: first.tenantId, dashboardId, userId, requestId: 'dashboard-report-test', now: new Date(), signal,
        }))
      }
      const authorizedPdf = await prepare(reportId, ownerId)
      expect(authorizedPdf.input.html).toContain('Support form')
      expect(authorizedPdf.input.html).toContain('<p class="metric">7</p>')
      expect(await renderDashboardReportPdf(reportKernel, authorizedPdf, signal)).toEqual(Buffer.from('%PDF-1.7'))
      const maskedPdf = await prepare(reportId, recipient.id)
      expect(maskedPdf.input.html).toContain('Widget unavailable')
      expect(maskedPdf.input.html).not.toContain('Support form')
      expect(maskedPdf.input.html).not.toContain('class="metric"')
      await expect(prepare(foreignReportId, ownerId)).rejects.toMatchObject({ code: 'dashboard.not_found' })
      const hiddenTargets = await owner(schedulePath + '/recipients?kind=user&q=another-owner')
      expect(dashboardReportRecipientsSchema.parse(await hiddenTargets.json()).items).toEqual([])
      const plan = { cron: '0 9 * * 1', timeZone: 'Europe/Tallinn', format: 'pdf', enabled: true,
        recipients: [{ kind: 'user', userId: recipient.id }, { kind: 'role', roleKey: 'admin', mode: 'each' }] }
      const revision = { 'If-Match': getTag(draft) }
      expect((await admin(schedulePath, 'PUT', plan, revision)).status).toBe(403)
      expect((await owner(schedulePath, 'PUT', { ...plan, cron: '90 9 * * 1' }, revision)).status).toBe(422)
      expect((await owner(schedulePath, 'PUT', { ...plan, timeZone: 'Wrong/Zone' }, revision)).status).toBe(422)
      expect((await owner(schedulePath, 'PUT', { ...plan, recipients: [{ kind: 'role', roleKey: 'editor', mode: 'each' }] }, revision)).status).toBe(422)
      const activated = await owner(schedulePath, 'PUT', plan, revision)
      expect(activated.status, await activated.clone().text()).toBe(200)
      const scheduled = dashboardReportScheduleStateSchema.parse(await activated.json())
      expect(scheduled.schedule).toEqual(plan)
      expect(scheduled.nextAt).toMatch(/T0[67]:00:00/u)
      const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: plan.timeZone })
      expect(weekday.format(new Date(scheduled.nextAt ?? ''))).toBe('Monday')
      expect((await owner(schedulePath, 'PUT', { ...plan, enabled: false }, revision)).status).toBe(409)
      const dueAt = new Date(scheduled.nextAt ?? '')
      const tickAt = new Date(dueAt.getTime() + 60_000)
      const failures: string[] = []
      const planner = createDashboardReportDispatcher({ database, kernel: reportKernel, clock, report: () => { failures.push('dispatch') } })
      const eligibleAdmin = await actor(first.tenantId, first.ids.get('admin') ?? expect.unreachable(), 'later-admin')
      expect((await eligibleAdmin(roleRestricted)).status).toBe(200)
      await actor(second.tenantId, second.ids.get('admin') ?? expect.unreachable(), 'unrelated-admin')
      await actor(first.tenantId, first.ids.get('admin') ?? expect.unreachable(), 'inactive-admin')
      await pool.query("UPDATE core.users SET status = 'suspended' WHERE email = 'inactive-admin@example.test'")
      const [lateAdmin] = await pool.query("SELECT id FROM core.users WHERE email = 'later-admin@example.test'")
      const reports = () => pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'core.dashboard_report_requested'
        AND payload->'subject'->>'id' = $2 ORDER BY payload->'data'->>'userId'`, [first.tenantId, reportId])
      const [scheduleRow] = await pool.query(`SELECT report_schedule_revision::text AS revision, next_report_at AS "nextAt"
        FROM plugin_analytics.dashboards WHERE tenant_id = $1 AND id = $2`, [first.tenantId, reportId])
      const scheduledVersion = v.strictObject({ revision: v.string(), nextAt: v.date() }).parse(scheduleRow)
      const unavailableDatabase: typeof database = { ...database, withTenant(tenantId, operation) {
        return database.withTenant(tenantId, async tx => {
          await operation(tx)
          throw new Error('transaction interrupted before commit')
        })
      } }
      const interrupted = createDashboardReportDispatcher({ database: unavailableDatabase, kernel: reportKernel, clock,
        report: () => { failures.push('interrupted') } })
      expect(await interrupted.dispatchDue(tickAt, signal)).toBe(0)
      expect(await reports()).toEqual([])
      expect(failures).toEqual(['interrupted'])
      const moved = 'dedicated:dashboard-fixture'
      await pool.query('UPDATE core.tenants SET db_target = $2 WHERE id = $1', [first.tenantId, moved])
      expect(await planner.dispatchDue(tickAt, signal)).toBe(0)
      expect(await reports()).toEqual([])
      await pool.query("UPDATE core.tenants SET db_target = 'shared' WHERE id = $1", [first.tenantId])
      const ticks = await Promise.all([planner.dispatchDue(tickAt, signal), planner.dispatchDue(tickAt, signal)])
      expect(ticks.toSorted()).toEqual([0, 1])
      const expectedEvents = [recipient.id, identity.parse(lateAdmin).id].toSorted().map(userId => ({
        data: { userId, dueAt: dueAt.toISOString(), scheduleRevision: scheduledVersion.revision },
      }))
      expect(await reports()).toEqual(expectedEvents)
      expect(await planner.dispatchDue(tickAt, signal)).toBe(0)
      expect(await reports()).toEqual(expectedEvents)
      expect(failures).toEqual(['interrupted'])
      const advanced = dashboardReportScheduleStateSchema.parse(await (await owner(schedulePath)).json())
      expect(advanced.nextAt).toBe(clock.nextCronOccurrence(plan.cron, plan.timeZone, tickAt)?.toISOString())
      expect((await owner(schedulePath, 'PUT', plan, { 'If-Match': getTag(activated) })).status).toBe(409)
      const [deliveryEvent] = await pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.dashboard_report_requested'
          AND payload->'subject'->>'id' = $2 AND payload->'data'->>'userId' = $3
      `, [first.tenantId, reportId, recipient.id])
      const sent: string[] = []
      const subscription = registerDashboardReportDelivery({ kernel: reportKernel, publicUrl: origin,
        render: await createFormEmailRenderer(), smtpAvailable: async () => true, send: async (_, message) => {
          expect(message.preparedPdf?.filename).toBe('dashboard-report-' + dueAt.toISOString().slice(0, 10) + '.pdf')
          sent.push(String(message.to))
        } })
      const outbox = kernel.events.outbox ?? expect.unreachable('Expected the report outbox')
      const processor = new EventProcessor(outbox, kernel.events.consumers, () => tickAt)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'analytics:read') WHERE tenant_id = $1 AND key = 'admin'", [first.tenantId])
      onPdf = async html => {
        expect(html).toContain('Support form')
        await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'analytics:read') WHERE tenant_id = $1 AND key = 'admin'", [first.tenantId])
      }
      await expect(processor.consume(subscription.id, deliveryEvent?.payload)).rejects.toMatchObject({ code: 'dashboard.report_changed' })
      expect(sent).toEqual([])
      onPdf = async html => {
        expect(html).toContain('Widget unavailable')
        expect(html).not.toContain('Support form')
      }
      expect(await processor.consume(subscription.id, deliveryEvent?.payload)).toBe('consumed')
      expect(await processor.consume(subscription.id, deliveryEvent?.payload)).toBe('duplicate')
      expect(sent).toEqual(['first-admin@example.test'])
      onPdf = undefined
      const currentTag = getTag(await owner(schedulePath))
      const beforeVisibility = await owner(roleRestricted)
      expect((await owner(roleRestricted, 'PATCH', { ...definition, workspaceId: first.workspaceId, ...widgetDefinition(first.formId) },
        { 'If-Match': getTag(beforeVisibility) })).status).toBe(200)
      expect((await owner(schedulePath, 'PUT', { ...plan, enabled: false }, { 'If-Match': currentTag })).status).toBe(409)
      await expect(prepare(reportId, recipient.id)).rejects.toMatchObject({ code: 'dashboard.not_found' })
      const latest = await owner(schedulePath)
      const paused = await owner(schedulePath, 'PUT', { ...plan, enabled: false }, { 'If-Match': getTag(latest) })
      expect(paused.status, await paused.clone().text()).toBe(200)
      expect(await paused.json()).toMatchObject({ nextAt: null, schedule: { ...plan, enabled: false } })
      expect((await (second.members.get('owner') ?? expect.unreachable())(schedulePath)).status).toBe(404)
      delivery.available = false
      const unavailable = await owner(schedulePath)
      expect(await unavailable.clone().json()).toMatchObject({ available: false, nextAt: null })
      expect((await owner(schedulePath, 'PUT', plan, { 'If-Match': getTag(unavailable) })).status).toBe(409)

      await pool.query("UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = 'analytics'", [first.tenantId])
      expect((await owner(metricPath)).status).toBe(404)
      await pool.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [first.tenantId, first.workspaceId])
      expect(page.parse(await (await owner(options + 'workspaces')).json()).items).toEqual([{ id: separateWorkspace }])
      expect((await owner(roleRestricted)).status).toBe(404)
      expect(page.parse(await (await owner()).json()).items.map(item => item.id)).not.toContain(created.get(first.tenantId))
    } finally { await kernel.stop() }
  })
}, 35_000)
