import { fileURLToPath } from 'node:url'
import { createIdentitySessions, createWrongformKernel, dashboardSchema, dashboardWidgetResultSchema, emptySchema, newId, runMigrations } from '@wrongform/kernel'
import { createDashboardRoutes, createHttpApp, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const analytics = { id: 'analytics', package: '@wrongform/plugin-analytics', version: '0.1.0', trust: 'core' } as const
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.35.0', trust: 'core' } as const
const origin = 'https://forms.example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('shows a live saved inbox query with the dashboard viewer’s current permissions', { timeout: 30_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runMigrations(pool, { plugins: [{ manifest: { ...analytics, dependsOn: {} },
      packageDirectory: fileURLToPath(new URL('../../../plugins/analytics', import.meta.url)) }] })
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const secondUser = newId('usr')
    const version = newId('fv')
    const [sharedView, personalView] = [newId('svw'), newId('svw')] as const
    const [summary, secret, team] = [newId('nd'), newId('nd'), newId('nd')] as const
    const base = emptySchema('en')
    const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
    const schema = {
      ...base, pages: base.pages.map(page => ({ ...page, children: [summary, secret, team] })),
      nodes: {
        [summary]: { ...field, id: summary, key: 'summary', label: { en: 'Summary' } },
        [team]: { ...field, id: team, key: 'team', type: 'core-fields/select', label: { en: 'Team' },
          props: { options: [{ value: 'ops', label: { en: 'Operations' } }] } },
        [secret]: { ...field, id: secret, key: 'secret', label: { en: 'Secret' }, sensitive: true },
      },
    }
    await pool.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Reviewer','saved-view@example.test')", [secondUser])
    await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
      [newId('mem'), tenantId, secondUser, roleId])
    await pool.query("UPDATE core.roles SET permissions = ARRAY['analytics:read','analytics:manage','submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    await pool.query(`
      INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      SELECT $3,tenant_id,id,1,$4,'fixture',$5,0,created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, formId, version, schema, { [fields.id]: fields.version }])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    await pool.query(`
      INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,status,"values",respondent_email,meta,deleted_at)
      SELECT 'sub_' || lpad(number::text,26,'0'), $1,$2,$3,number,CASE WHEN number=12 THEN 'new' ELSE 'reviewing' END,
        jsonb_build_object('summary','Case ' || number,'secret','protected-marker','team','ops'),'untargeted@example.test','{}',
        CASE WHEN number=13 THEN now() END FROM generate_series(1,13) AS number
    `, [tenantId, formId, version])
    const query = { columns: ['status', 'values.summary', 'values.secret', 'values.team'],
      filter: { field: 'status', op: 'eq', value: 'reviewing' }, sort: [{ field: 'number', dir: 'desc' }] }
    await pool.query(`
      INSERT INTO core.saved_views (id,tenant_id,form_id,owner_id,name,query)
      SELECT $3,tenant_id,id,NULL,'Review queue',$5::jsonb FROM core.forms WHERE tenant_id=$1 AND id=$2
      UNION ALL SELECT $4,tenant_id,id,created_by,'Personal queue',$5::jsonb FROM core.forms WHERE tenant_id=$1 AND id=$2
    `, [tenantId, formId, sharedView, personalView, query])
    const kernel = await createWrongformKernel({
      directory: fileURLToPath(new URL('../../../deploy', import.meta.url)), database, installationPool: pool,
      plugins: [analytics, fields], corePackages: new Map([[analytics.id, analytics.package], [fields.id, fields.package]]),
      hookLogger: { warn() {}, error() {} },
    })
    try {
      expect(kernel.plugins.status(analytics.id)?.state).toBe('ready')
      expect(kernel.plugins.status(fields.id)?.state).toBe('ready')
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true),($1,$3,true)', [tenantId, analytics.id, fields.id])
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const second = await sessions.issue(secondUser, { mfaSatisfied: false })
      await sessions.switchTenant(second, tenantId)
      const secondCookie = sessionCookies(second).map(value => value.split(';', 1)[0]).join('; ')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, publicUrl: origin, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createDashboardRoutes(kernel),
      })
      const dashboard = await app.fetch(new Request(origin + '/api/v1/dashboards', {
        method: 'POST', headers: { cookie, origin, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Reviews', visibility: { kind: 'tenant' },
          widgets: [sharedView, personalView].map((viewId, index) => ({ id: 'table-' + index, type: 'analytics/saved-view', config: { formId, viewId } })),
          layout: [0, 1].map(y => ({ widgetId: 'table-' + y, x: 0, y, w: 12, h: 1 })) }),
      }))
      expect(dashboard.status, await dashboard.clone().text()).toBe(201)
      const path = '/api/v1/dashboards/' + dashboardSchema.parse(await dashboard.json()).id
      const get = (suffix: string, browserCookie = cookie) => app.fetch(new Request(origin + path + suffix, { headers: { cookie: browserCookie } }))
      const shared = await get('/widgets/table-0', secondCookie)
      expect(shared.status, await shared.clone().text()).toBe(200)
      expect(shared.headers.get('cache-control')).toBe('private, no-store')
      const result = dashboardWidgetResultSchema.parse(await shared.json())
      if (result.kind !== 'saved-view') expect.unreachable('Expected saved view rows')
      expect(result.columns.map(column => column.field)).toEqual(['number', 'status', 'values.summary', 'values.team'])
      expect(result.rows.map(row => row.number)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
      expect(result.rows[0]?.cells).toEqual({ number: 11, status: 'reviewing', 'values.summary': 'Case 11', 'values.team': 'ops' })
      expect(result.columns.some(column => 'options' in column)).toBe(false)
      const described = dashboardWidgetResultSchema.parse(await (await get('/widgets/table-0?includeOptions=true', secondCookie)).json())
      if (described.kind !== 'saved-view') expect.unreachable('Expected saved view rows')
      expect(described.columns.at(-1)).toEqual({ field: 'values.team', kind: 'text', label: { en: 'Team' },
        options: [{ value: 'ops', label: { en: 'Operations' } }] })
      expect(result.hasMore).toBe(true)
      expect((await get('/widgets/table-1')).status).toBe(200)
      expect((await get('/widgets/table-1', secondCookie)).status).toBe(404)
      await pool.query("UPDATE core.saved_views SET query = $3, name = 'New queue' WHERE tenant_id = $1 AND id = $2",
        [tenantId, sharedView, { ...query, filter: { field: 'status', op: 'eq', value: 'new' } }])
      expect(await (await get('/widgets/table-0')).json()).toMatchObject({ name: 'New queue', rows: [{ number: 12 }], hasMore: false })
      await pool.query("UPDATE core.roles SET permissions = array_remove(permissions, 'submissions:read') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await get('', secondCookie)).status).toBe(200)
      expect((await get('/widgets/table-0', secondCookie)).status).toBe(404)
    } finally { await kernel.stop() }
  })
})
