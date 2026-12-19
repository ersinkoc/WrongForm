import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createApiKeyToken, createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, eventEnvelopeSchema, EventProcessor, newId, runCoreMigrations, WfError } from '@wrongform/kernel'
import {
  createExportScheduleRoutes, createFileAccessRoutes, createFormEmailRenderer, createHttpApp, createLocalStorage, createResponseExportJob, createResponseExportRoutes, createTenantAuthenticator, registerResponseExportNotice, sessionCookies,
} from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://response-export.example.test'
const accepted = v.object({ id: v.string() })
const fileLink = v.object({ url: v.string(), expiresAt: v.string() })
const everyExportPermission = ['submissions:read', 'submissions:export']

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates and downloads only an authenticated requester’s current export', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 63)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const versionId = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$4::jsonb,'fixture','{}',0,'fixture')`, [tenantId, formId, versionId, emptySchema('en')])
    const [form] = await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published'
      WHERE tenant_id = $1 AND id = $2 RETURNING created_by`, [tenantId, formId, versionId])
    if (typeof form?.created_by !== 'string') throw new Error('Missing fixture owner')
    const owner = form.created_by
    const id = newId('sub')
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",meta)
      VALUES ($4,$1,$2,$3,1,'new','{}','{}'),($5,$1,$2,$3,2,'other','{}','{}')`, [tenantId, formId, versionId, id, newId('sub')])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('exports-core', '0.1.0', 'core', '{}', 'installed', 'fixture-job')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'exports-core',true)", [tenantId])
    const root = await mkdtemp(join(tmpdir(), 'wrongform-export-api-test-'))
    const realKernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const kernel = { ...realKernel, isCurrentPlugin: (plugin: string, candidate: string | null) =>
        plugin === 'exports-core' && candidate === 'fixture-job' }
      kernel.registries.exports.registerForReload('exports-core', {
        name: 'csv', label: { en: 'CSV' }, mime: 'text/csv', extension: 'csv', async write({ rows }, out) {
          const writer = out.getWriter()
          const encoder = new TextEncoder()
          try {
            await writer.write(encoder.encode('Sayı\r\n'))
            for await (const row of rows) await writer.write(encoder.encode(`${row.number}\r\n`))
            await writer.close()
          } finally { writer.releaseLock() }
        },
      })
      const storage = { name: 'local', driver: createLocalStorage(root) }
      const options = { database, kernel, storage, masterKey, publicUrl: origin }
      const authorization = kernel.authorization ?? expect.unreachable('Missing authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        security: { requests: kernel.requests, publicUrl: origin, authenticate: createTenantAuthenticator({ database, sessions,
          resolvePermissions: authorization.resolvePermissions }) },
        routes: [...createResponseExportRoutes(options), ...createFileAccessRoutes(options),
          ...createExportScheduleRoutes({ kernel, clock: new PostgresJobQueue(url, () => {}), storageAvailable: true })] })
      const job = createResponseExportJob({ database, kernel, storage, progress: true, report: () => expect.unreachable('Export cleanup failure') })
      const headers = { origin, cookie, 'x-wf-csrf': csrfToken }
      const request = (path: string, scope: Record<string, string> = headers, body?: object, key?: string) => app.fetch(new Request(new URL(path, origin), {
        method: body ? 'POST' : 'GET', headers: { ...scope, ...(body && { 'content-type': 'application/json' }),
          ...(key && { 'idempotency-key': key }) }, ...(body && { body: JSON.stringify(body) }),
      }))
      const grantRole = (permissions: string[]) => pool.query('UPDATE core.roles SET permissions = $3::text[] WHERE tenant_id = $1 AND id = $2', [tenantId, roleId, permissions])
      const collection = `/api/v1/forms/${formId}/exports`
      const input = { format: 'csv', ids: [id], columns: ['number'], filter: { field: 'status', op: 'eq', value: 'new' } }
      expect((await request(collection, headers, input)).status).toBe(403)
      await grantRole(everyExportPermission)
      expect(await (await request(collection)).json()).toEqual({ items: [], nextCursor: null, formats: ['csv'] })
      expect((await request(collection, headers, { ...input, includeFiles: true })).status).toBe(422)
      const key = 'fixture-selected-csv'
      const created = await request(collection, headers, input, key)
      expect(created.status).toBe(202)
      expect(created.headers.get('ratelimit-limit')).toBe('12')
      const requested = accepted.parse(await created.json())
      const status = `/api/v1/exports/${requested.id}`
      const content = status + '/content'
      const preflight = () => app.fetch(new Request(new URL(content + '?tenant=' + tenantId, origin), { method: 'HEAD', headers }))
      expect(created.headers.get('location')).toBe(status)
      expect(await (await request(collection, headers, input, key)).json()).toEqual({ id: requested.id, status: 'queued' })
      expect((await request(collection, headers, { ...input, columns: ['status'] }, key)).status).toBe(409)
      expect(await (await request(status)).json()).toMatchObject({ status: 'queued', processedCount: 0, rowCount: null })
      expect((await request(status + '/url')).status).toBe(404)
      expect((await preflight()).status).toBe(404)
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(1)
      await job.handle({ tenantId, exportId: requested.id }, new AbortController().signal)
      expect(await (await request(status)).json()).toMatchObject({ status: 'ready', processedCount: 1, rowCount: 1 })
      const outbox = kernel.events.outbox ?? expect.unreachable('Missing outbox')
      const processor = new EventProcessor(outbox, kernel.events.consumers)
      const render = await createFormEmailRenderer()
      let mailAvailable = true
      const send = vi.fn<Parameters<typeof registerResponseExportNotice>[0]['send']>(async () => {
        if (!mailAvailable) throw new WfError('plugin.unavailable', 'No fixture email channel')
      })
      const notice = registerResponseExportNotice({ consumers: kernel.events.consumers, database, send, render, publicUrl: origin })
      async function eventFor(id: string) {
        const [row] = await pool.query(`SELECT payload FROM core.outbox
          WHERE tenant_id = $1 AND type = 'export.completed' AND payload#>>'{subject,id}' = $2`, [tenantId, id])
        return eventEnvelopeSchema.parse(row?.payload)
      }
      const finished = await eventFor(requested.id)
      const replayNotice = () => outbox.transaction({ tenantId, actor: { kind: 'system' }, now: new Date(), requestId: 'fixture-notice' },
        tx => tx.emit('export.completed', finished.data, { subject: finished.subject }))
      await Promise.all([processor.consume(notice.id, finished), processor.consume(notice.id, finished)])
      expect(send).toHaveBeenCalledOnce()
      const email = send.mock.calls[0]?.[1]
      expect(email).toMatchObject({ template: 'export-ready', to: 'editor@example.test', content: { subject: 'Realtime form · Export ready' } })
      expect(email?.content?.text).toContain(`${origin}/admin/forms/${formId}/submissions?export=${requested.id}`)
      expect(email?.content?.text).not.toContain('sig=')
      mailAvailable = false
      await processor.consume(notice.id, await replayNotice())
      expect(send).toHaveBeenCalledTimes(2)
      mailAvailable = true
      const link = fileLink.parse(await (await request(status + '/url')).json())
      expect(link.url).toMatch(/^\/api\/v1\/exports\//u)
      const good = await request(link.url)
      expect(good.status).toBe(200)
      expect(good.headers.get('content-type')).toBe('text/csv; charset=utf-8')
      expect(good.headers.get('content-disposition')).toContain('realtime-form-')
      const csv = 'Sayı\r\n1\r\n'
      expect(good.headers.get('content-length')).toBe(String(Buffer.byteLength(csv)))
      expect(new TextDecoder('utf-8', { fatal: true }).decode(await good.arrayBuffer())).toBe(csv)
      const head = await preflight()
      expect(head.status).toBe(200)
      expect(head.headers.get('content-disposition')).toBe(good.headers.get('content-disposition'))
      expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(csv)))
      expect(await head.text()).toBe('')
      const direct = await request(content + '?tenant=' + tenantId)
      expect(direct.status).toBe(200)
      expect(direct.headers.get('cache-control')).toBe('private, no-store')
      expect(await direct.text()).toBe(csv)
      expect((await request(content, {})).status).toBe(401)
      expect((await request(content + '?tenant=' + newId('tnt'))).status).toBe(404)
      expect((await request(content + '?tenant=' + tenantId + '&tenant=' + tenantId)).status).toBe(422)
      expect((await request(link.url, {})).status).toBe(401)
      expect((await request(status + '/download')).status).toBe(404)
      const ranged = await request(content, { ...headers, range: 'bytes=0-0' })
      expect(ranged.status).toBe(206)
      expect(ranged.headers.get('content-type')).toBe('text/csv; charset=utf-8')
      expect(ranged.headers.get('content-range')).toBe(`bytes 0-0/${Buffer.byteLength(csv)}`)
      expect(await ranged.text()).toBe('S')
      const duplicateSignature = new URL(link.url, origin)
      duplicateSignature.searchParams.append('sig', 'fixture-duplicate')
      const denied = await request(duplicateSignature.href)
      expect(denied.status).toBe(404)
      const malformedSignature = link.url.replace(/([?&]sig=)[^&]*/u, '$1%')
      expect((await request(malformedSignature)).status).toBe(404)
      expect(await denied.json()).toMatchObject({ code: 'file.not_found' })
      const [stored] = await pool.query('SELECT file_id FROM core.exports WHERE tenant_id = $1 AND id = $2', [tenantId, requested.id])
      if (typeof stored?.file_id !== 'string') throw new Error('Missing fixture export file')
      expect(await pool.query('SELECT mime FROM core.files WHERE tenant_id = $1 AND id = $2', [tenantId, stored.file_id])).toEqual([{ mime: 'text/csv' }])
      expect((await request(`/files/${stored.file_id}${new URL(link.url, origin).search}`, {})).status).toBe(404)
      await grantRole(['submissions:read'])
      await processor.consume(notice.id, await replayNotice())
      expect(send).toHaveBeenCalledTimes(2)
      expect((await request(link.url)).status).toBe(403)
      expect((await preflight()).status).toBe(403)
      expect((await request(content)).status).toBe(403)
      await grantRole(everyExportPermission)
      await pool.query("UPDATE core.files SET expires_at = clock_timestamp() - interval '1 second' WHERE tenant_id = $1 AND id = $2", [tenantId, stored.file_id])
      expect((await request(link.url)).status).toBe(404)
      expect((await request(status + '/url')).status).toBe(404)
      expect((await preflight()).status).toBe(404)
      expect((await request(content)).status).toBe(404)

      const second = accepted.parse(await (await request(collection, headers, input, 'another-export-fixture')).json())
      const resultPage = v.object({ items: v.array(accepted), nextCursor: v.string().nullable() })
      const firstPage = resultPage.parse(await (await request(collection + '?limit=1')).json())
      expect(firstPage.items.map(item => item.id)).toEqual([second.id])
      const cursor = firstPage.nextCursor ?? expect.unreachable('Missing export history cursor')
      const nextPage = resultPage.parse(await (await request(`${collection}?limit=1&cursor=${cursor}`)).json())
      expect(nextPage.items.map(item => item.id)).toEqual([requested.id])
      expect(nextPage.nextCursor).toBeNull()
      const openApi = v.object({ paths: v.record(v.unknown()) }).parse(await (await request('/api/v1/openapi.json')).json())
      expect(openApi.paths['/api/v1/forms/{id}/exports']).toMatchObject({
        post: { responses: { '429': { headers: { 'Retry-After': { schema: { type: 'string' } } } } } },
      })
      expect(openApi.paths['/api/v1/exports/{id}/download']).toMatchObject({
        get: { responses: { '200': { content: { 'application/octet-stream': {} } } } },
      })
      expect(openApi.paths['/api/v1/exports/{id}/content']).toMatchObject({
        head: { responses: { '200': { description: 'Export file metadata' } } },
        get: { responses: { '200': { content: { 'application/octet-stream': {} } } } },
      })

      const apiId = newId('key')
      const api = createApiKeyToken(tenantId)
      await pool.query(`INSERT INTO core.api_keys (id, tenant_id, name, prefix, token_hash, scopes, created_by)
        VALUES ($1,$2,'Exporter',$3,$4,$5::text[],$6)`, [apiId, tenantId, api.prefix, api.digest, everyExportPermission, owner])
      const apiHeaders = { authorization: `Bearer ${api.token}` }
      expect((await request(status, apiHeaders)).status).toBe(404)
      expect((await request(content, apiHeaders)).status).toBe(404)
      const schedules = `/api/v1/forms/${formId}/export-schedules`
      expect((await request(schedules, apiHeaders)).status).toBe(403)
      expect(await (await request(schedules + '/recipients?q=edit')).json()).toEqual({ items: [{ id: owner, name: 'Editor' }], nextCursor: null })
      const scheduleInput = { name: 'Daily report', cron: '30 9 * * *', timeZone: 'Europe/Tallinn',
        format: 'csv', query: { columns: ['number'] }, recipientIds: [owner] }
      for (const invalid of [{ cron: '@daily' }, { timeZone: 'Wrong/Zone' }, { recipientIds: [owner, owner] },
        { recipientIds: [newId('usr')] }, { query: { ids: [id] } }]) {
        expect((await request(schedules, headers, { ...scheduleInput, ...invalid })).status).toBe(422)
      }
      const createdSchedule = await request(schedules, headers, scheduleInput, 'daily-fixture')
      expect(createdSchedule.status).toBe(201)
      const schedule = accepted.parse(await createdSchedule.json())
      const schedulePath = `${schedules}/${schedule.id}`
      expect(await (await request(schedules, headers, scheduleInput, 'daily-fixture')).json()).toMatchObject(schedule)
      expect(await (await request(schedules)).json()).toMatchObject({ items: [schedule], nextCursor: null })
      const fetchedSchedule = await request(schedulePath)
      const tag = fetchedSchedule.headers.get('etag') ?? expect.unreachable('Missing schedule revision')
      expect(await fetchedSchedule.json()).toMatchObject({ ...scheduleInput, enabled: true, nextAt: expect.any(String), revision: 1 })
      const patchSchedule = (input: object, etag: string) => app.fetch(new Request(new URL(schedulePath, origin), {
        method: 'PATCH', headers: { ...headers, 'content-type': 'application/json', 'if-match': etag }, body: JSON.stringify(input),
      }))
      const peer = newId('usr')
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'peer@example.test','Peer')", [peer])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), tenantId, peer, roleId])
      const peerSession = await sessions.issue(peer, { mfaSatisfied: false })
      await sessions.switchTenant(peerSession, tenantId)
      const peerHeaders = { cookie: sessionCookies(peerSession).map(value => value.split(';', 1)[0]).join('; ') }
      expect((await request(schedulePath, peerHeaders)).status).toBe(404)
      expect(await (await request(schedules, peerHeaders)).json()).toEqual({ items: [], nextCursor: null })
      const paused = await patchSchedule({ enabled: false }, tag)
      expect(paused.status).toBe(200)
      expect(await paused.json()).toMatchObject({ enabled: false, nextAt: null, revision: 2 })
      expect((await patchSchedule({ enabled: true }, tag)).status).toBe(409)
      const resumed = await patchSchedule({ enabled: true, name: 'Morning report' }, paused.headers.get('etag') ?? '')
      expect(resumed.status).toBe(200)
      expect(await resumed.json()).toMatchObject({ name: 'Morning report', enabled: true, nextAt: expect.any(String), revision: 3 })
      expect(await pool.query(`SELECT type FROM core.outbox WHERE tenant_id = $1 AND payload#>>'{subject,id}' = $2 ORDER BY occurred_at,id`,
        [tenantId, schedule.id])).toEqual([{ type: 'export.schedule_created' }, { type: 'export.schedule_updated' }, { type: 'export.schedule_updated' }])
      const apiCreated = await request(collection, apiHeaders, input, 'api-export-fixture')
      expect(apiCreated.status).toBe(202)
      expect(apiCreated.headers.get('ratelimit-remaining')).toBe('11')
      const own = accepted.parse(await apiCreated.json())
      expect((await request(`/api/v1/exports/${own.id}`)).status).toBe(404)
      await job.handle({ tenantId, exportId: own.id }, new AbortController().signal)
      await processor.consume(notice.id, await eventFor(own.id))
      expect(send).toHaveBeenCalledTimes(2)
      const apiLink = fileLink.parse(await (await request(`/api/v1/exports/${own.id}/url`, apiHeaders)).json())
      const apiDownload = await request(apiLink.url, apiHeaders)
      expect(apiDownload.headers.get('content-type')).toBe('text/csv; charset=utf-8')
      expect(await apiDownload.text()).toBe(csv)
      await pool.query('UPDATE core.api_keys SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, apiId])
      expect((await request(apiLink.url, apiHeaders)).status).toBe(401)

      const other = newId('tnt')
      const otherRole = newId('rol')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-export','Other','active','realtime-test')", [other])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'exporter','Exporter',$3::text[])", [otherRole, other, everyExportPermission])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), other, owner, otherRole])
      const otherSession = await sessions.issue(owner, { mfaSatisfied: false })
      await sessions.switchTenant(otherSession, other)
      const switched = { cookie: sessionCookies(otherSession).map(value => value.split(';', 1)[0]).join('; ') }
      expect((await request(schedulePath, switched)).status).toBe(404)
      expect((await request(status, switched)).status).toBe(404)
      expect((await request(link.url, switched)).status).toBe(404)

      const transformer = newId('tsc')
      const foreignTransformer = newId('tsc')
      const scriptSource = 'export default ({ columns, row }) => columns.length === 1 && columns[0] === "number" ? [row[0] + 10] : [0]'
      for (const [scopeId, script] of [[tenantId, transformer], [other, foreignTransformer]] as const) {
        await pool.query(`INSERT INTO core.tenant_scripts (tenant_id, id, kind, name, created_by)
          VALUES ($1,$2,'export','double_for_report',$3)`, [scopeId, script, owner])
        await pool.query(`INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
          VALUES ($1,$2,1,$4,encode(sha256(convert_to($4,'UTF8')),'hex'),$3),
            ($1,$2,2,$5,encode(sha256(convert_to($5,'UTF8')),'hex'),$3)`,
        [scopeId, script, owner, scriptSource, 'export default () => []'])
        await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 1 WHERE tenant_id = $1 AND id = $2", [scopeId, script])
      }
      expect(await (await request(collection)).json()).toMatchObject({ transformers: [{ id: transformer, name: 'double_for_report' }] })
      expect((await request(collection, headers, { ...input, transformer: foreignTransformer })).status).toBe(422)
      const transformed = await request(collection, headers, { ...input, transformer }, 'transformed-fixture')
      expect(transformed.status).toBe(202)
      const transformedJob = accepted.parse(await transformed.json())
      await pool.query('UPDATE core.tenant_scripts SET active_version = 2 WHERE tenant_id = $1 AND id = $2', [tenantId, transformer])
      await job.handle({ tenantId, exportId: transformedJob.id }, new AbortController().signal)
      const transformedPath = `/api/v1/exports/${transformedJob.id}`
      const transformedLink = fileLink.parse(await (await request(transformedPath + '/url')).json())
      expect(await (await request(transformedLink.url)).text()).toBe('Sayı\r\n11\r\n')
      const faulty = await request(collection, headers, { ...input, transformer }, 'faulty-transform-fixture')
      expect(faulty.status).toBe(202)
      const faultyJob = accepted.parse(await faulty.json())
      await job.handle({ tenantId, exportId: faultyJob.id }, new AbortController().signal)
      const faultyPath = `/api/v1/exports/${faultyJob.id}`
      expect(await (await request(faultyPath)).json()).toMatchObject({ status: 'failed', failureCode: 'export.transform_failed' })
      expect((await request(faultyPath + '/url')).status).toBe(404)

      expect(faulty.headers.get('ratelimit-remaining')).toBe('3')
      for (const remaining of ['2', '1', '0']) {
        const replay = await request(collection, headers, input, key)
        expect(replay.status).toBe(202)
        expect(replay.headers.get('ratelimit-remaining')).toBe(remaining)
        expect(await replay.json()).toEqual({ id: requested.id, status: 'queued' })
      }
      const exhausted = await request(collection, headers, input, 'after-export-budget')
      expect(exhausted.status).toBe(429)
      expect(await exhausted.json()).toMatchObject({ code: 'rate_limited' })
      expect(exhausted.headers.get('retry-after')).toMatch(/^[1-9][0-9]*$/u)
      expect(await pool.query('SELECT id FROM core.exports WHERE tenant_id = $1', [tenantId])).toHaveLength(5)
      expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'core.export_requested'", [tenantId])).toHaveLength(5)
      expect((await request(collection)).status).toBe(200)
      expect((await request(faultyPath)).status).toBe(200)
      const otherTenant = await request(collection, { ...switched, origin, 'x-wf-csrf': otherSession.csrfToken }, input, 'other-export-budget')
      expect(otherTenant.status).toBe(404)
      expect(otherTenant.headers.get('ratelimit-remaining')).toBe('11')
    } finally { await realKernel.stop(); await rm(root, { recursive: true, force: true }) }
  })
})
