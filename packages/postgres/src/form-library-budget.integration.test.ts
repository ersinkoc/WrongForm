import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFormRoutes, createHttpApp, createSessionAuthenticator, startServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const page = v.object({
  items: v.array(v.object({ id: v.string() })),
  nextCursor: v.string().nullable(),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('serves a thousand-form library through real HTTP within the page budget', {
  tags: ['form-library-timing'], timeout: 25_000,
}, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 71)
    const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
    const [existing] = await pool.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const visible = v.string().parse(existing?.workspace_id)
    const hidden = newId('ws')
    const inactiveWorkspace = newId('ws')
    const archived = newId('frm')
    const other = newId('tnt')
    const otherWorkspace = newId('ws')
    const otherForm = newId('frm')

    await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, 'other-library', 'Other', 'active', 'realtime-test')", [other])
    await pool.query('INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, $3), ($4, $5, $6)',
      [hidden, tenantId, 'Restricted', otherWorkspace, other, 'Other workspace'])
    await pool.query("INSERT INTO core.workspaces (id, tenant_id, name, archived_at) VALUES ($1, $2, 'Archived', statement_timestamp())",
      [inactiveWorkspace, tenantId])
    const fixtures = Array.from({ length: 999 }, (_, offset) => {
      const index = offset + 1
      return {
        id: newId('frm'), tenant_id: tenantId, workspace_id: index % 3 === 0 ? hidden : visible,
        slug: `fixture-${index}`, status: index % 2 === 0 ? 'draft' : 'closed',
        title: index % 5 === 0 ? `Equipment request ${index}` : `Travel request ${index}`, deleted: false,
      }
    })
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by, deleted_at)
      SELECT fixture.id, fixture.tenant_id, fixture.workspace_id, fixture.title, fixture.slug, fixture.status,
        existing.draft_schema, existing.created_by, CASE WHEN fixture.deleted THEN statement_timestamp() END
      FROM core.forms existing CROSS JOIN jsonb_to_recordset($3::text::jsonb)
        AS fixture(id text, tenant_id text, workspace_id text, title text, slug text, status text, deleted boolean)
      WHERE existing.tenant_id = $1 AND existing.id = $2
    `, [tenantId, formId, JSON.stringify([
      ...fixtures,
      { id: archived, tenant_id: tenantId, workspace_id: visible, slug: 'archived', title: 'Archived', status: 'archived', deleted: true },
      { id: otherForm, tenant_id: other, workspace_id: otherWorkspace, slug: 'other', title: 'Other', status: 'draft', deleted: false },
    ])])

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
    const sessions = createIdentitySessions(database, { masterKey })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      routes: createFormRoutes(kernel),
    })
    const server = await startServer({ kernel, mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
    const origin = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}`
    const durations: number[] = []
    const get = (path: string) => fetch(new URL(`/api/v1/forms${path}`, origin), { headers: { cookie } })

    async function readPages(path: string, filters: Readonly<Record<string, string>>) {
      const ids = new Set<string>()
      const params = new URLSearchParams(filters)
      while (true) {
        const start = performance.now()
        const response = await get(`${path}?${params}`)
        expect(response.status).toBe(200)
        const raw: unknown = await response.json()
        const duration = performance.now() - start
        durations.push(duration)
        const phase = params.has('cursor') ? 'continuation' : 'first page'
        expect(duration, `GET /forms${path} (${Object.keys(filters).join(', ')}, ${phase}) returned in ${duration.toFixed(1)} ms`).toBeLessThan(300)
        const { items, nextCursor } = page.parse(raw)
        for (const { id } of items) {
          expect(ids.has(id), 'Cursor pages must not repeat records').toBe(false)
          ids.add(id)
        }
        if (nextCursor === null) return [...ids]
        expect(items.length).toBeGreaterThan(0)
        expect(nextCursor).not.toBe(params.get('cursor'))
        params.set('cursor', nextCursor)
      }
    }

    try {
      const warmup = await get('?limit=1')
      expect(warmup.status).toBe(200)
      await warmup.arrayBuffer()
      expect(await readPages('', { limit: '137' })).toEqual([formId, ...fixtures.map(item => item.id)].sort())
      expect(await readPages('/readable-workspaces', { limit: '1' })).toEqual([visible, hidden].sort())
      expect(await readPages('', { workspaceId: visible, q: 'a query with no matching forms' })).toEqual([])
      expect((await get('?workspaceId=' + inactiveWorkspace)).status).toBe(404)
      expect((await get('?workspaceId=' + otherWorkspace)).status).toBe(404)
      await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ($1, $2, $3, 'role', $4, ARRAY['forms:read'])`, [newId('wsg'), tenantId, visible, roleId])
      expect(await readPages('', { limit: '131' })).toEqual([formId, ...fixtures.filter(item => item.workspace_id === visible).map(item => item.id)].sort())
      expect(await readPages('', { workspaceId: visible, q: 'EQUIPMENT', status: 'draft', limit: '19' })).toEqual(fixtures
        .filter(item => item.workspace_id === visible && item.status === 'draft' && item.title.startsWith('Equipment')).map(item => item.id).sort())
      expect(await readPages('/readable-workspaces', { limit: '1' })).toEqual([visible])
      expect((await get(`?workspaceId=${encodeURIComponent(hidden)}`)).status).toBe(403)
      process.stdout.write(JSON.stringify({ libraryForms: 1000, pages: durations.length, maximumMs: Math.max(...durations) }) + '\n')
    } finally { await server.stop() }
  })
})
