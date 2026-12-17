import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import {
  createExportScheduleRoutes, createHttpApp, createInboxActionRoutes, createSavedViewRoutes, createSessionAuthenticator,
  createSubmissionAssigneesRoute, createSubmissionBulkRoute, createSubmissionDetailRoute, createSubmissionListRoute,
  createSubmissionNoteMentionsRoute, createSubmissionNotificationsRoute, createSubmissionRemovalRoute,
  createWorkflowNotificationPreferencesRoutes, createWorkflowNotificationRoutes, sessionCookies,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const publicUrl = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const identity = v.object({ id: v.string() })
const page = v.object({ items: v.array(identity) })
const query = { filter: { field: 'status', op: 'eq', value: 'new' } }
const actionPlugin = 'inbox-fixture'
const example = { id: 'example-inbox-action', package: '@wrongform/plugin-example-inbox-action', version: '0.1.0', trust: 'platform' } as const

async function installExample(directory: string) {
  await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
  await symlink(fileURLToPath(new URL('../../../plugins/examples/inbox-action/', import.meta.url)),
    join(directory, 'node_modules', example.package), 'junction')
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
    [example.id]: { package: example.package, version: example.version, trust: example.trust, permissions: [] },
  } }))
}
const preferences = '/me/notification-preferences'
const notifications = '/notifications'

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces inbox view, assignee and export schedule access for each default role', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['plugins', 'migrations'])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-inbox-action-'))
    const kernel = await (async () => {
      await installExample(directory)
      return createWrongformKernel({ directory, database, installationPool: pool, plugins: [example], hookLogger: { warn() {}, error() {} } })
    })().catch(async (error: unknown) => {
      await rm(directory, { recursive: true, force: true })
      throw error
    })
    try {
      expect(kernel.plugins.status(example.id)?.state).toBe('ready')
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 182) })
      const clock = new PostgresJobQueue(url, () => {})
      const actionsCalled: { tenantId: string | null | undefined; ids: readonly string[] }[] = []
      kernel.registries.inboxActions.registerForReload(actionPlugin, {
        name: 'review', label: { en: 'Queue review' }, icon: 'check', permission: 'submissions:edit', scope: 'single',
        async execute(ids) {
          actionsCalled.push({ tenantId: kernel.requests.require().tenantId, ids })
          return { message: { en: 'Review queued' } }
        },
      })
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status)
        VALUES ($1,'1.0.0','core','{}','installed')`, [actionPlugin])
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [
          ...createSavedViewRoutes(kernel), ...createExportScheduleRoutes({ kernel, clock, storageAvailable: true }),
          createSubmissionAssigneesRoute(kernel), createSubmissionListRoute(kernel), createSubmissionDetailRoute(kernel),
          createSubmissionNoteMentionsRoute(kernel), createSubmissionNotificationsRoute(kernel), createSubmissionBulkRoute(kernel),
          createSubmissionRemovalRoute(kernel), ...createInboxActionRoutes(kernel), ...createWorkflowNotificationRoutes(kernel),
          ...createWorkflowNotificationPreferencesRoutes(database, kernel.requests),
        ],
      })
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('inbox-fixture','Inbox fixture','{}')")

      async function signIn(userId: string, tenantId: string) {
        const session = await sessions.issue(userId, { mfaSatisfied: false })
        await sessions.switchTenant(session, tenantId)
        const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
        return async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
          const response = await app.fetch(new Request(publicUrl + '/api/v1' + path, { method,
            headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
            ...(body && { body: JSON.stringify(body) }),
          }))
          expect(response.status, method + ' ' + path).toBe(status)
          return response
        }
      }

      async function seedOrganization(slug: string, number: number) {
        const tenantId = newId('tnt')
        await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,'inbox-fixture','active')", [tenantId, slug])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, actionPlugin])
        const users = []
        for (const key of roles) {
          const id = newId('usr')
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [id, key, `${key}@${slug}.example.test`])
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, tenantId, key, systemRolePermissions[key]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), tenantId, id, roleId])
          users.push({ id, key, notice: newId('ntf'), request: await signIn(id, tenantId) })
        }
        const owner = users.find(user => user.key === 'owner') ?? expect.unreachable('Expected the owner')
        const admin = users.find(user => user.key === 'admin') ?? expect.unreachable('Expected the admin')
        const workspaceId = newId('ws')
        const formId = newId('frm')
        const version = newId('fv')
        const submissionId = newId('sub')
        const closedId = newId('sub')
        const schema = emptySchema('en')
        await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Inbox')", [workspaceId, tenantId])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,title,slug,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'Inbox form','inbox','draft',$4::jsonb,$5)`, [formId, tenantId, workspaceId, schema, owner.id])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,$4::jsonb,'current','{}',0,$5)`, [version, tenantId, formId, schema, owner.id])
        await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
          [tenantId, formId, version])
        await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
          VALUES ($1,$3,$4,$5,$6,'new','{}','{}'), ($2,$3,$4,$5,$7,'closed','{}','{}')`,
        [submissionId, closedId, tenantId, formId, version, number, number + 1])
        for (const { id, notice } of users) {
          await pool.query(`INSERT INTO core.notifications (id,tenant_id,user_id,kind,source_event_id,data)
            VALUES ($1,$2,$3,'task_assigned',$4,$5::jsonb)`, [notice, tenantId, id, newId('evt'), { formId, submissionId, taskId: newId('wft') }])
        }
        const outbox = kernel.events.outbox ?? expect.unreachable('Expected the outbox')
        await outbox.transaction({ tenantId, actor: { kind: 'system' }, requestId: 'inbox-fixture', now: new Date() }, tx =>
          tx.emit('core.notify_team_requested', { deliveryId: newId('ntf'), ciphertext: 'fixture', keyVersion: 1 },
            { subject: { type: 'submission', id: submissionId } }))
        const form = '/forms/' + formId
        const views = form + '/views'
        const schedules = form + '/export-schedules'
        const personal = await owner.request(views, 201, 'POST', { name: 'Owner view', visibility: 'personal', query })
        const shared = await owner.request(views, 201, 'POST', { name: 'Shared view', visibility: 'shared', query })
        const scheduleInput = { name: 'Morning export', cron: '0 9 * * *', timeZone: 'Europe/Tallinn',
          format: 'csv', query: { columns: ['number'] }, recipientIds: [owner.id, admin.id], enabled: false }
        const schedule = await owner.request(schedules, 201, 'POST', scheduleInput)
        return {
          tenantId, form, formId, submissionId, closedId, views, schedules, scheduleInput, users, owner, admin, number,
          personal: { ...identity.parse(await personal.json()), headers: revision(personal) },
          shared: { ...identity.parse(await shared.json()), headers: revision(shared) },
          schedule: { ...identity.parse(await schedule.json()), headers: revision(schedule) },
        }
      }

      const north = await seedOrganization('north-inbox', 11)
      const south = await seedOrganization('south-inbox', 21)
      for (const [current, other] of [[north, south], [south, north]] as const) {
        const ownerView = current.views + '/' + current.personal.id
        const sharedView = current.views + '/' + current.shared.id
        const ownerSchedule = current.schedules + '/' + current.schedule.id
        const submissions = current.form + '/submissions'
        const memberIds = current.users.map(user => user.id).sort()
        const recipientIds = [current.owner.id, current.admin.id].sort()
        for (const { id, key, request } of current.users) {
          const canEditShared = key === 'owner' || key === 'admin' || key === 'reviewer'
          const canSchedule = key === 'owner' || key === 'admin'
          const response = await request(current.views, 200)
          const ids = page.parse(await response.json()).items.map(item => item.id).sort()
          expect(ids).toEqual((key === 'owner' ? [current.shared.id, current.personal.id] : [current.shared.id]).sort())
          expect(await (await request(sharedView, 200)).json()).toMatchObject({ name: 'Shared view', visibility: 'shared' })
          expect(await (await request(submissions + '?view=' + current.shared.id, 200)).json())
            .toMatchObject({ items: [{ number: current.number }] })
          await request(current.views + '/' + other.shared.id, 404)
          await request(other.views, 404)
          await request(submissions + '?view=' + other.personal.id, 404)
          if (key !== 'owner') {
            await request(ownerView, 404)
            await request(ownerView, 404, 'PATCH', { name: 'Hidden update' }, current.personal.headers)
            await request(ownerView, 404, 'DELETE', undefined, current.personal.headers)
            await request(submissions + '?view=' + current.personal.id, 404)
          }
          const created = await request(current.views, 201, 'POST', { name: 'My inbox', visibility: 'personal', query })
          const view = identity.parse(await created.json())
          const personal = current.views + '/' + view.id
          await request(personal, 200)
          const renamed = await request(personal, 200, 'PATCH', { name: 'My filtered inbox' }, revision(created))
          expect(await renamed.json()).toMatchObject({ name: 'My filtered inbox', revision: 2 })
          expect(await (await request(submissions + '?view=' + view.id, 200)).json()).toMatchObject({ items: [{ number: current.number }] })
          await request(personal, 204, 'DELETE', undefined, revision(renamed))
          await request(personal, 404)

          const newShared = await request(current.views, canEditShared ? 201 : 403, 'POST', { name: 'Another shared view', visibility: 'shared', query })
          const assignees = await request(submissions + '/assignees', canEditShared ? 200 : 403)
          if (canEditShared) {
            expect(page.parse(await assignees.json()).items.map(item => item.id).sort()).toEqual(memberIds)
            const path = current.views + '/' + identity.parse(await newShared.json()).id
            const edited = await request(path, 200, 'PATCH', { name: 'Updated shared view' }, revision(newShared))
            expect(await edited.json()).toMatchObject({ name: 'Updated shared view' })
            await request(path, 204, 'DELETE', undefined, revision(edited))
          } else {
            await request(sharedView, 403, 'PATCH', { name: 'Denied shared update' }, current.shared.headers)
            await request(sharedView, 403, 'DELETE', undefined, current.shared.headers)
          }

          const list = await request(current.schedules, canSchedule ? 200 : 403)
          const recipients = await request(current.schedules + '/recipients', canSchedule ? 200 : 403)
          const input = { ...current.scheduleInput, name: 'My export' }
          const newSchedule = await request(current.schedules, canSchedule ? 201 : 403, 'POST', input)
          if (!canSchedule) {
            await request(ownerSchedule, 403)
            await request(ownerSchedule, 403, 'PATCH', { name: 'Denied schedule update' }, current.schedule.headers)
            continue
          }
          expect(page.parse(await list.json()).items.map(item => item.id)).toEqual(key === 'owner' ? [current.schedule.id] : [])
          expect(page.parse(await recipients.json()).items.map(item => item.id).sort()).toEqual(recipientIds)
          await request(ownerSchedule, key === 'owner' ? 200 : 404)
          if (key !== 'owner') await request(ownerSchedule, 404, 'PATCH', { name: 'Hidden schedule update' }, current.schedule.headers)
          await request(current.schedules + '/' + other.schedule.id, 404)
          await request(other.schedules, 404)
          const reviewer = current.users.find(user => user.key === 'reviewer') ?? expect.unreachable('Expected the reviewer')
          await request(current.schedules, 422, 'POST', { ...input, recipientIds: [reviewer.id] })
          await request(current.schedules, 422, 'POST', { ...input, recipientIds: [other.owner.id] })
          const path = current.schedules + '/' + identity.parse(await newSchedule.json()).id
          const saved = await request(path, 200, 'PATCH', { name: 'Renamed export', recipientIds: [id] }, revision(newSchedule))
          expect(await saved.json()).toMatchObject({ name: 'Renamed export', enabled: false, nextAt: null, recipientIds: [id] })
          const peer = key === 'owner' ? current.admin : current.owner
          await peer.request(path, 404)
          await peer.request(path, 404, 'PATCH', { name: 'Peer update' }, revision(saved))
        }
      }

      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        const responsePath = '/submissions/' + current.submissionId
        const foreignPath = '/submissions/' + foreign.submissionId
        const read = await current.owner.request(responsePath, 200)
        const foreignRead = await foreign.owner.request(foreignPath, 200)
        const action = current.form + '/inbox-actions'
        const foreignAction = foreign.form + '/inbox-actions'
        const review = '/' + actionPlugin + '/review'
        for (const { id, key, notice, request } of current.users) {
          const canEdit = key === 'owner' || key === 'admin' || key === 'reviewer'
          const canHide = key === 'owner' || key === 'admin'
          expect(await (await request(preferences, 200)).json()).toEqual({ inApp: true, email: false, dailyDigest: false })
          const update = { inApp: true, email: true, dailyDigest: key === 'owner' }
          expect(await (await request(preferences, 200, 'PATCH', update)).json()).toEqual(update)
          expect(await (await request(notifications, 200)).json()).toMatchObject({ unread: 1, items: [{ id: notice, readAt: null }] })
          await request(`${notifications}/${foreign.owner.notice}`, 404, 'PATCH', { read: true })
          if (key !== 'owner') await request(`${notifications}/${current.owner.notice}`, 404, 'PATCH', { read: true })
          await request(`${notifications}/${notice}`, 204, 'PATCH', { read: true })
          expect(await (await request(notifications, 200)).json()).toMatchObject({ unread: 0, items: [{ id: notice, readAt: expect.any(String) }] })
          expect(await (await request(responsePath + '/notifications', 200)).json()).toEqual({ receipt: null, team: [{ status: 'queued', count: 1 }] })
          await request(foreignPath + '/notifications', 404)
          const mentions = await request(responsePath + '/notes/mentions', canEdit ? 200 : 403)
          if (canEdit) expect(page.parse(await mentions.json()).items.map(item => item.id).sort())
            .toEqual(current.users.filter(user => user.id !== id).map(user => user.id).sort())
          await request(foreignPath + '/notes/mentions', 404)
          expect(await (await request(action, 200)).json()).toMatchObject({ items: canEdit ? [{ pluginId: actionPlugin, name: 'review' }] : [] })
          await request(foreignAction, 404)
          const selected = { ids: [current.submissionId], mode: 'single' }
          const executed = await request(action + review, canEdit ? 200 : 403, 'POST', selected)
          if (canEdit) {
            expect(await executed.json()).toEqual({ message: { en: 'Review queued' } })
            await request(action + review, 404, 'POST', { ...selected, ids: [foreign.submissionId] })
          }
          await request(foreignAction + review, 404, 'POST', { ...selected, ids: [foreign.submissionId] })
          const tags = { ids: selected.ids, action: 'addTags', params: { tags: [key] } }
          const changed = await request('/submissions/bulk', canEdit ? 200 : 403, 'POST', { ...tags, formId: current.formId })
          if (canEdit) expect(await changed.json()).toEqual({ matched: 1, updated: 1 })
          await request('/submissions/bulk', 404, 'POST', { ...tags, formId: foreign.formId, ids: [foreign.submissionId] })
          await request(foreignPath, canHide ? 404 : 403, 'DELETE', undefined, revision(foreignRead))
          if (!canHide) await request(responsePath, 403, 'DELETE', undefined, revision(read))
        }
      }
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [north.tenantId, example.id])
      const inboxActions = north.form + '/inbox-actions'
      const reviewBatch = inboxActions + '/' + example.id + '/review-batch'
      const reader = north.users.find(user => user.key === 'viewer') ?? expect.unreachable('Expected an inbox reader')
      const catalogue = await reader.request(inboxActions, 200)
      expect(await catalogue.json()).toMatchObject({ items: [{
        pluginId: example.id, name: 'review-batch', scope: 'bulk',
        paramsSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 200 } }, required: ['limit'] },
      }] })
      const selection = { ids: [north.submissionId, north.closedId], mode: 'bulk' }
      const result = await reader.request(reviewBatch, 200, 'POST', { ...selection, params: { limit: 1 } })
      expect(await result.json()).toEqual({ message: {
        en: '2 selected · exceeds the limit of 1.', tr: '2 yanıt seçildi · 1 yanıtlık sınırı aşıyor.',
      } })
      const withinLimit = await reader.request(reviewBatch, 200, 'POST', { ...selection, params: { limit: 2 } })
      expect(await withinLimit.json()).toEqual({ message: {
        en: '2 selected · within the limit of 2.', tr: '2 yanıt seçildi · 2 yanıtlık sınırın içinde.',
      } })
      await reader.request(reviewBatch, 422, 'POST', { ...selection, params: { limit: 201 } })
      await reader.request(reviewBatch, 422, 'POST', { ids: [north.submissionId], mode: 'single', params: { limit: 2 } })
      await reader.request(reviewBatch, 404, 'POST', { ...selection, ids: [north.submissionId, south.submissionId], params: { limit: 2 } })
      await south.owner.request(south.form + '/inbox-actions/' + example.id + '/review-batch', 404, 'POST', {
        ids: [south.submissionId], mode: 'bulk', params: { limit: 2 },
      })
      await pool.query('UPDATE core.tenant_plugins SET enabled = false WHERE tenant_id = $1 AND plugin_id = $2', [north.tenantId, example.id])
      expect(await (await reader.request(inboxActions, 200)).json()).toEqual({ items: [] })
      await reader.request(reviewBatch, 404, 'POST', { ...selection, params: { limit: 2 } })

      for (const { owner, admin, submissionId, closedId } of [north, south]) {
        for (const [request, id] of [[owner.request, submissionId], [admin.request, closedId]] as const) {
          const path = '/submissions/' + id
          const latest = await request(path, 200)
          await request(path, 204, 'DELETE', undefined, revision(latest))
          await request(path, 404)
        }
      }
      expect(actionsCalled).toEqual([north, south].flatMap(({ tenantId, submissionId }) =>
        Array.from({ length: 3 }, () => ({ tenantId, ids: [submissionId] }))))
    } finally {
      try { await kernel.stop() } finally { await rm(directory, { recursive: true, force: true }) }
    }
  })
}, 40_000)
