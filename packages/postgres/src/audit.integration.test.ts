import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { createIdentitySessions, createJsonLogWriter, EventCatalog, EventProcessor, newId, Outbox, PluginEvents, RequestContextStore } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const deployment = { id: 'audit', package: '@wrongform/plugin-audit', version: '0.1.0', trust: 'core' } as const
const example = { id: 'example-hello', package: '@wrongform/plugin-example-hello', version: '0.1.0', trust: 'platform' } as const
const source = 'audit.audit-core-events'
const auditPath = '/api/v1/audit'
const testPage = v.object({ items: v.array(v.object({ id: v.string(), seq: v.string(), action: v.string() })), nextCursor: v.string().nullable() })

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('captures core management events through the audit plugin and serves a scoped audit history', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-audit-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await symlink(fileURLToPath(new URL('../../../plugins/audit/', import.meta.url)), join(directory, 'node_modules', deployment.package), 'junction')
    await symlink(fileURLToPath(new URL('../../../plugins/example-hello/', import.meta.url)), join(directory, 'node_modules', example.package), 'junction')
    const { id, ...installation } = deployment
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [id]: { ...installation, permissions: ['audit:capture'] },
      [example.id]: { package: example.package, version: example.version, trust: example.trust,
        permissions: ['hooks:form.beforePublish', 'events:subscribe:tenant.created', 'http:routes'] },
    } }))
    await writeFile(join(directory, 'index.html'), '<!doctype html><html><head><!-- wrongform:import-map --></head><body></body></html>')
    await withTestDatabase(async ({ pool, url }) => {
      const masterKey = Buffer.alloc(32, 41)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const queue = new PostgresJobQueue(url, () => {})
      const logs: unknown[] = []
      const logWriter = createJsonLogWriter(new Writable({
        write(chunk: Buffer, _encoding, done) { logs.push(JSON.parse(chunk.toString()) as unknown); done() },
      }))
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(),
        corePackages: new Map([[id, installation.package]]), logWriter, hookLogger: logWriter,
        config: { publicUrl: 'https://audit.example.test', database: { url, platformUrl: url }, masterKey: masterKey.toString('base64'),
          storage: { default: 'local' }, plugins: [deployment, example] },
        http: { hostname: '127.0.0.1', port: 0, adminDirectory: directory,
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const operator = newId('usr')
        const owner = newId('usr')
        const viewer = newId('usr')
        await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
          ($1, 'Operator', 'operator@example.test', true), ($2, 'Owner', 'owner@example.test', false), ($3, 'Viewer', 'viewer@example.test', false)`, [operator, owner, viewer])
        const sessions = createIdentitySessions(database, { masterKey })
        const [platform, primarySession, otherSession, viewerSession] = await Promise.all([
          sessions.issue(operator, { mfaSatisfied: true }), sessions.issue(owner, { mfaSatisfied: false }),
          sessions.issue(owner, { mfaSatisfied: false }), sessions.issue(viewer, { mfaSatisfied: false }),
        ])
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}`
        function request(path: string, session = primarySession, body?: object) {
          return fetch(base + path, { method: body ? 'POST' : 'GET', headers: {
            cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken,
            ...(body && { 'content-type': 'application/json' }),
          }, ...(body && { body: JSON.stringify(body) }) })
        }
        const privateName = 'private-fixture@example.test'
        const limits = { members: 8, forms: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
        expect((await request('/api/platform/v1/plans', platform, { id: 'audit-demo', name: privateName, limits })).status).toBe(201)
        async function tenant(slug: string) {
          const response = await request('/api/platform/v1/tenants', platform, { slug, name: slug, planId: 'audit-demo', ownerUserId: owner })
          expect(response.status).toBe(201)
          return v.object({ id: v.string() }).parse(await response.json()).id
        }
        const firstId = await tenant('primary')
        const foreignId = await tenant('foreign')
        await Promise.all([sessions.switchTenant(primarySession, firstId), sessions.switchTenant(otherSession, foreignId)])
        const [role] = await pool.query(`SELECT id FROM core.roles WHERE tenant_id = $1 AND key = 'viewer'`, [firstId])
        await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')`,
          [newId('mem'), firstId, viewer, String(role?.id)])
        await sessions.switchTenant(viewerSession, firstId)
        const denied = await request(`${auditPath}?private=${encodeURIComponent(privateName)}`, viewerSession)
        expect(denied.status).toBe(403)
        const deniedRequestId = denied.headers.get('x-request-id')
        expect(deniedRequestId).toMatch(/^req_/u)
        const diagnostics = logs.filter(entry => typeof entry === 'object' && entry !== null
          && 'requestId' in entry && entry.requestId === deniedRequestId)
        expect(diagnostics).toEqual([expect.objectContaining({
          levelName: 'warn', msg: 'HTTP access denied', status: 403, operationId: 'listAuditEntries',
        })])
        expect(JSON.stringify(diagnostics)).not.toContain(privateName)
        expect(JSON.stringify(diagnostics)).not.toContain(viewerSession.token)
        expect((await fetch(base + auditPath)).status).toBe(401)

        const outbox = new PluginEvents(new RequestContextStore(), database)
        outbox.catalog.define('fixture-private', 'notice.created', 1, v.strictObject({ value: v.string() }))
        const emit = (type: string, data: object, subject: { id: string; type: string }, now = '2026-11-30T01:00:00.000Z') =>
          (outbox.outbox ?? expect.unreachable('Missing outbox')).transaction({ tenantId: firstId, now: new Date(now),
            actor: { kind: 'user', id: owner }, requestId: newId('req') }, tx => tx.emit(type, data, { subject }))
        const subject = { type: 'role', id: newId('rol') }
        const auditList = (filter: object, session = primarySession) => request(`${auditPath}?filter=${encodeURIComponent(JSON.stringify(filter))}`, session)
        await pool.query(`ALTER TABLE core.audit_log ADD CONSTRAINT fixture_audit_failure CHECK (action <> 'role.deleted') NOT VALID`)
        const retry = await emit('role.deleted', { key: 'expired' }, subject, '2026-11-30T02:00:00.000Z')
        const created = await emit('role.created', { key: privateName }, subject)
        const custom = await emit('fixture-private.notice.created', { value: privateName }, subject)
        await vi.waitFor(async () => {
          expect(await pool.query(`SELECT status FROM core.event_deliveries WHERE tenant_id = $1 AND event_id = $2 AND consumer = $3`,
            [firstId, retry.id, source])).toEqual([{ status: 'retry_wait' }])
          expect(await pool.query(`SELECT source_event_id FROM core.audit_log WHERE tenant_id = $1 AND action = 'role.created'`, [firstId]))
            .toEqual([{ source_event_id: created.id }])
        }, { timeout: 7_000, interval: 50 })
        expect(await pool.query('SELECT 1 FROM core.event_consumptions WHERE tenant_id = $1 AND event_id = $2', [firstId, retry.id])).toEqual([])
        expect(await pool.query('SELECT 1 FROM core.audit_log WHERE tenant_id = $1 AND source_event_id = $2', [firstId, retry.id])).toEqual([])
        await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_audit_failure')
        await pool.query('UPDATE core.event_deliveries SET next_attempt_at = clock_timestamp() WHERE tenant_id = $1 AND event_id = $2', [firstId, retry.id])

        await vi.waitFor(async () => {
          expect(await pool.query(`SELECT action FROM core.audit_log WHERE tenant_id = $1 ORDER BY action`, [firstId])).toEqual([
            { action: 'member.joined' }, { action: 'role.created' }, { action: 'role.deleted' }, { action: 'tenant.created' },
          ])
          expect(await pool.query(`SELECT source_event_id FROM core.audit_log WHERE tenant_id IS NULL AND action = 'plan.created'`))
            .toEqual([{ source_event_id: expect.stringMatching(/^evt_/u) }])
        }, { timeout: 7_000, interval: 50 })
        expect(await pool.query('SELECT 1 FROM core.tenant_plugins WHERE plugin_id = $1', [id])).toEqual([])
        expect(await pool.query('SELECT 1 FROM core.audit_log WHERE tenant_id = $1 AND source_event_id = $2', [firstId, custom.id])).toEqual([])
        const duplicate = new PluginEvents(new RequestContextStore(), database)
        duplicate.captureAudit({ id, trust: 'core' })
        const processor = new EventProcessor(new Outbox(database, new EventCatalog()), duplicate.consumers)
        await expect(processor.consume(source, created)).resolves.toBe('duplicate')
        duplicate.captureAudit({ id: 'second-audit', trust: 'core' })
        await expect(processor.consume('second-audit.audit-core-events', created)).resolves.toBe('consumed')
        expect(await pool.query('SELECT source_event_id FROM core.audit_log WHERE tenant_id = $1 AND source_event_id = $2', [firstId, created.id]))
          .toEqual([{ source_event_id: created.id }])

        const response = await auditList({ actor: { type: 'user', id: owner }, action: 'role.created', subject,
          from: '2026-11-30T01:00:00.000Z', to: '2026-11-30T02:00:00.000Z' })
        expect(response.headers.get('cache-control')).toBe('no-store')
        const content = await response.text()
        expect(content).not.toContain(privateName)
        expect(JSON.parse(content)).toMatchObject({ items: [{ action: 'role.created', actor: { id: owner, type: 'user' }, subject,
          occurredAt: created.occurredAt, data: {}, sourceEventId: created.id }], nextCursor: null })
        expect(await (await auditList({ to: created.occurredAt, subject })).json()).toEqual({ items: [], nextCursor: null })
        expect(await (await auditList({ subject }, otherSession)).json()).toEqual({ items: [], nextCursor: null })
        expect(await (await auditList({ action: 'plan.created' })).json()).toEqual({ items: [], nextCursor: null })
        expect(await (await auditList({ action: 'role.created', from: '2026-11-30T03:00:00+02:00', to: retry.occurredAt })).json())
          .toMatchObject({ items: [{ sourceEventId: created.id }] })
        expect((await auditList({ from: retry.occurredAt, to: created.occurredAt })).status).toBe(422)
        expect((await auditList({ from: '2026-11-30T01:00:00+16:00' })).status).toBe(422)
        expect((await auditList({ from: '0000-01-01T00:00:00.000Z' })).status).toBe(422)
        expect((await auditList({ subject: { type: 'role', unknown: 'field' } })).status).toBe(422)
        expect((await request(`${auditPath}?filter=%7B`)).status).toBe(422)
        const page = testPage.parse(await (await request(`${auditPath}?limit=2`)).json())
        expect(page.nextCursor).toBeTruthy()
        const next = testPage.parse(await (await request(`${auditPath}?cursor=${page.nextCursor}`)).json())
        expect(new Set([...page.items, ...next.items].map(entry => entry.id)).size).toBe(4)
        const sequence = [...page.items, ...next.items].map(entry => BigInt(entry.seq))
        expect(sequence).toEqual([...sequence].sort((a, b) => a > b ? -1 : 1))

        // Two-digit sequence numbers must come before one-digit ones, and no entry may be lost between pages.
        for (let index = 0; index < 6; index++) await emit('role.updated', { key: `role-${index}` }, { type: 'role', id: newId('rol') })
        await vi.waitFor(async () => expect(await pool.query('SELECT count(*)::int AS count FROM core.audit_log WHERE tenant_id = $1', [firstId]))
          .toEqual([{ count: 10 }]), { timeout: 15_000, interval: 50 })
        const listed: number[] = []
        for (let cursor: string | null = ''; cursor !== null;) {
          const current = testPage.parse(await (await request(`${auditPath}?limit=5${cursor && `&cursor=${cursor}`}`)).json())
          listed.push(...current.items.map(entry => Number(entry.seq)))
          cursor = current.nextCursor
        }
        expect(listed).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
        await expect(pool.query('UPDATE core.audit_log SET action = $1 WHERE tenant_id = $2', ['altered', firstId])).rejects.toThrow(/append-only/u)

        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)', [firstId, example.id])
        const observed = await emit('tenant.created', { slug: 'primary', planId: 'audit-demo' }, { id: firstId, type: 'tenant' })
        await vi.waitFor(() => expect(logs).toContainEqual(expect.objectContaining({
          msg: 'Hello example observed tenant creation', levelName: 'info', pluginId: example.id, tenantId: firstId,
          requestId: observed.correlationId,
        })), { timeout: 7_000, interval: 50 })
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 45_000)
