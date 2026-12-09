import { createIdentitySessions, createWrongformKernel, EventProcessor, newId, PluginEvents, runCoreMigrations } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { createHttpApp, createLegalHoldManagementRoutes, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages organization hold history while limiting access to the private reason', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createLegalHoldManagementRoutes(kernel),
      })
      const base = 'https://forms.example.test/api/v1/tenant/legal-holds'
      const get = (suffix = '') => app.fetch(new Request(base + suffix, { headers: { cookie } }))
      const post = (body: object | null, suffix = '', headers: Record<string, string> = {}) => app.fetch(new Request(base + suffix, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, ...headers, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      }))
      const revision = (result: Response) => result.headers.get('etag') ?? expect.unreachable('Expected a hold ETag')
      expect((await get()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'gdpr:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const reason = 'Private fixture case notes'
      const input = { subjectType: 'form', subjectId: formId, reason }
      const key = { 'Idempotency-Key': 'open-first-hold' }

      expect((await post({ ...input, subjectType: 'submission' })).status).toBe(422)
      expect((await post({ ...input, subjectId: newId('frm') })).status).toBe(404)
      const created = await post(input, '', key)
      expect(created.status, await created.clone().text()).toBe(201)
      const path = created.headers.get('location')?.slice('/api/v1/tenant/legal-holds'.length) ?? expect.unreachable('Expected a location')
      const id = path.slice(1)
      const body: unknown = await created.json()
      expect(body).toMatchObject({ id, subjectId: formId, releasedAt: null, releasedBy: null })
      expect(body).not.toHaveProperty('reason')
      expect(await (await post(input, '', key)).json()).toEqual(body)
      expect((await post({ ...input, reason: 'Different notes' }, '', key)).status).toBe(409)
      expect((await post(input)).status).toBe(409)
      expect(await (await get()).json()).toEqual({ items: [body], nextCursor: null })
      const detail = await get(path)
      expect(revision(detail)).toBe(revision(created))
      expect(await detail.json()).toMatchObject({ reason })

      const other = newId('tnt')
      const otherForm = newId('frm')
      const otherHold = newId('lhd')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-company','Other company','active','realtime-test')", [other])
      const workspace = newId('ws')
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other workspace')", [workspace, other])
      await pool.query(`
        INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        SELECT $1,$2,$3,'other-form','Other form','draft',draft_schema,created_by FROM core.forms WHERE tenant_id = $4 AND id = $5
      `, [otherForm, other, workspace, tenantId, formId])
      await pool.query(`
        INSERT INTO core.legal_holds (id,tenant_id,subject_type,subject_id,created_by,reason)
        SELECT $1,tenant_id,'form',id,created_by,'Other notes' FROM core.forms WHERE tenant_id = $2 AND id = $3
      `, [otherHold, other, otherForm])
      expect((await post({ ...input, subjectId: otherForm })).status).toBe(404)
      expect((await get('/' + otherHold)).status).toBe(404)

      const released = await post(null, path + '/release', { 'If-Match': revision(created) })
      expect(released.status, await released.clone().text()).toBe(200)
      expect(await released.json()).toMatchObject({ id, releasedAt: expect.any(String), releasedBy: expect.any(String) })
      expect(await (await get()).json()).toEqual({ items: [], nextCursor: null })
      expect(await (await get('?status=released')).json()).toMatchObject({ items: [{ id }], nextCursor: null })
      expect((await post(null, path + '/release', { 'If-Match': revision(created) })).status).toBe(409)
      expect(revision(await post(null, path + '/release', { 'If-Match': revision(released) }))).toBe(revision(released))

      const replay = await pool.query('SELECT response FROM core.tenant_creation_requests WHERE tenant_id = $1 AND operation = $2',
        [tenantId, 'legal_hold.create'])
      expect(replay).toEqual([{ response: body }])
      expect(await pool.query('SELECT action, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq', [tenantId, id]))
        .toEqual(['legal_hold.created', 'legal_hold.released'].map(action => ({ action, data: { subjectType: 'form', subjectId: formId } })))
    } finally { await kernel.stop() }
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages assigned legal holds using current primary permissions and audit', async () => {
  await withTestDatabase(async ({ pool: source }) => {
    await withTestDatabase(async ({ pool: target }) => {
      await runCoreMigrations(source)
      await runCoreMigrations(target)
      const masterKey = Buffer.alloc(32, 55)
      const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
      await source.query("UPDATE core.roles SET permissions = array_append(permissions, 'gdpr:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      const workspace = newId('ws')
      const actor = newId('usr')
      const [primaryOnly, active, released] = [newId('lhd'), newId('lhd'), newId('lhd')]
      await target.query("INSERT INTO core.plans (id,name,limits) VALUES ('assigned-holds','Assigned holds','{}')")
      await target.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned-holds','Assigned holds','assigned-holds','active')", [tenantId])
      await target.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'assigned-form','Assigned form','draft','{}',$4)`, [formId, tenantId, workspace, actor])
      const insert = (pool: typeof source, id: string, reason: string) => pool.query(`INSERT INTO core.legal_holds
        (id,tenant_id,subject_type,subject_id,created_by,reason) VALUES ($1,$2,'form',$3,$4,$5)`, [id, tenantId, formId, actor, reason])
      await insert(source, primaryOnly, 'Retained fixture reason')
      await insert(target, released, 'Released fixture reason')
      await target.query('UPDATE core.legal_holds SET released_at = clock_timestamp(), released_by = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, released, actor])
      await insert(target, active, 'Assigned fixture reason')
      const assignedForm = newId('frm')
      await target.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'target-only-form','Target-only form','draft','{}',$4)`, [assignedForm, tenantId, workspace, actor])

      const sessions = createIdentitySessions(database, { masterKey })
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const targetDatabase = identityDatabase(target)
        const content: Pick<TenantContentRouter, 'read' | 'write'> = {
          read: (id, _, run) => targetDatabase.withTenant(id, run), write: (id, _, run) => targetDatabase.withTenant(id, run),
        }
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: createLegalHoldManagementRoutes(kernel, content),
        })
        const get = (path = '') => app.fetch(new Request('https://forms.example.test/api/v1/tenant/legal-holds' + path, { headers: { cookie } }))
        const page = await get()
        expect(page.status).toBe(200)
        expect(page.headers.get('cache-control')).toBe('no-store')
        const listed: unknown = await page.json()
        expect(listed).toMatchObject({ items: [{ id: active }], nextCursor: null })
        expect(JSON.stringify(listed)).not.toContain('reason')
        expect(await (await get('?status=released')).json()).toMatchObject({ items: [{ id: released }], nextCursor: null })
        expect(await (await get('/' + active)).json()).toMatchObject({ id: active, reason: 'Assigned fixture reason' })
        expect((await get('/' + primaryOnly)).status).toBe(404)

        const reason = 'Private assigned evidence'
        const post = (path: string, extra: Record<string, string>, body?: object) => app.fetch(
          new Request('https://forms.example.test/api/v1/tenant/legal-holds' + path, { method: 'POST',
            headers: { cookie, 'X-WF-CSRF': csrfToken, ...extra, ...(body && { 'Content-Type': 'application/json' }) },
            ...(body && { body: JSON.stringify(body) }) }),
        )
        const create = () => post('', { 'Idempotency-Key': 'assigned-hold' }, { subjectType: 'form', subjectId: assignedForm, reason })
        const created = await create()
        expect(created.status, await created.clone().text()).toBe(201)
        const opened: unknown = await created.json()
        expect(await (await create()).json()).toEqual(opened)
        expect(JSON.stringify(opened)).not.toContain(reason)
        const uri = created.headers.get('location') ?? expect.unreachable('Expected the hold location')
        const suffix = uri.slice('/api/v1/tenant/legal-holds'.length)
        const id = suffix.slice(1)
        expect(await (await get(suffix)).json()).toMatchObject({ reason })
        const firstRevision = created.headers.get('etag') ?? ''
        const release = await post(suffix + '/release', { 'If-Match': firstRevision })
        expect(release.status).toBe(200)
        expect((await post(suffix + '/release', { 'If-Match': firstRevision })).status).toBe(409)
        expect(await (await get(suffix)).json()).toMatchObject({ releasedAt: expect.any(String), reason })
        const events = await target.query("SELECT id, payload FROM core.outbox WHERE tenant_id = $1 AND payload #>> '{subject,id}' = $2 ORDER BY occurred_at", [tenantId, id])
        expect(events).toHaveLength(2)
        expect(JSON.stringify(events)).not.toContain(reason)
        expect(await source.query('SELECT id FROM core.legal_holds WHERE tenant_id = $1 AND id = $2', [tenantId, id])).toEqual([])
        const audit = new PluginEvents(kernel.requests, targetDatabase)
        audit.captureAudit({ id: 'audit-fixture', trust: 'core' })
        const processor = new EventProcessor(audit.outbox ?? expect.unreachable('Expected the assigned outbox'), audit.consumers, undefined, database)
        for (const event of events) expect(await processor.consume('audit-fixture.audit-core-events', event.payload)).toBe('consumed')
        expect(await source.query('SELECT action, data, source_event_id FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 ORDER BY seq', [tenantId, id]))
          .toEqual(['legal_hold.created', 'legal_hold.released'].map((action, index) => ({ action, data: { subjectType: 'form', subjectId: assignedForm },
            source_event_id: events[index]?.id })))
        expect(await target.query('SELECT id FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2', [tenantId, id])).toEqual([])

        const [version, response] = [newId('fv'), newId('sub')]
        await target.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$2,$3,1,'{}','hold-placement','{}',0,$4)`, [version, tenantId, assignedForm, actor])
        await target.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,"values",meta)
          VALUES ($1,$2,$3,$4,1,'{}','{}')`, [response, tenantId, assignedForm, version])
        let responseHold: Promise<Response> | undefined
        await target.transaction(async tx => {
          await tx.query('SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, assignedForm])
          responseHold = post('', {}, { subjectType: 'submission', subjectId: response, reason })
          await expect.poll(async () => (await target.query(`SELECT EXISTS (
            SELECT 1 FROM pg_catalog.pg_stat_activity WHERE datname = current_database()
              AND wait_event_type = 'Lock' AND query LIKE $1) AS waiting`, ['%FOR KEY SHARE OF f%']))[0]?.waiting, { timeout: 5_000 }).toBe(true)
        })
        expect((await responseHold)?.status).toBe(201)

        await source.query("UPDATE core.roles SET permissions = array_remove(permissions, 'gdpr:manage') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        expect((await get()).status).toBe(403)
        expect((await get('/' + active)).status).toBe(403)
        expect((await create()).status).toBe(403)
      } finally { await kernel.stop() }
    })
  })
}, 25_000)
