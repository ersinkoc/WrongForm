import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, EventDeliveries, EventProcessor, newId, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import { createAiPriceRoutes, createAuditChecksRoute, createHttpApp, createPlatformAiUsageRoute, createPlatformAuthenticator,
  createPlatformJobRoutes, createPlatformPluginRoutes, createPlatformSessionRoute, createFactorResetRoute, createPlatformTenancyRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const plan = 'platform-roles'
const installedPlugin = 'fixture-plugin'
type Session = Parameters<typeof sessionCookies>[0]

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('enforces platform authority and MFA across every platform operation', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$2,$3)', [plan, 'Platform roles', {}])
    const database = identityDatabase(pool, ['tenancy', 'jobs', 'outbox', 'plugins', 'audit'])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, installationPool: pool, plugins: [],
      hookLogger: { warn() {}, error() {} } })
    const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 192) })
    const queue = new PostgresJobQueue(url, () => expect.unreachable('Platform fixture queue failed'))
    try {
      await queue.start()
      const { outbox, consumers } = kernel.events
      if (!outbox) expect.unreachable('Expected the transactional outbox')
      const deliveries = new EventDeliveries(database, new EventProcessor(outbox, consumers), queue)
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status)
        VALUES ($1,'1.0.0','core','{}','installed')`, [installedPlugin])
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: [...createPlatformTenancyRoutes({ kernel, database }), ...createPlatformJobRoutes({ kernel, deliveries, queue }),
          ...createPlatformPluginRoutes(kernel), ...createAiPriceRoutes(database, kernel), createPlatformAiUsageRoute(database, kernel),
          createAuditChecksRoute(database), createPlatformSessionRoute(sessions),
          createFactorResetRoute({ sessions, kernel, emailAvailable: async () => false })],
      })
      async function seedOrganization(slug: string) {
        const id = newId('tnt')
        await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,$3,'active')`, [id, slug, plan])
        const members = []
        for (const role of roles) {
          const userId = newId('usr')
          const roleId = newId('rol')
          await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${slug}.example.test`])
          await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
            [roleId, id, role, systemRolePermissions[role]])
          await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
            [newId('mem'), id, userId, roleId])
          const session = await sessions.issue(userId, { mfaSatisfied: true })
          await sessions.switchTenant(session, id)
          members.push({ role, roleId, session })
        }
        return { id, members }
      }
      const north = await seedOrganization('north-platform')
      const south = await seedOrganization('south-platform')
      const adminId = newId('usr')
      await pool.query(`INSERT INTO core.users (id,name,email,is_platform_admin) VALUES ($1,'Platform operator','platform@example.test',true)`, [adminId])
      const reviewer = north.members.find(member => member.role === 'reviewer') ?? expect.unreachable('Expected the reviewer')
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), north.id, adminId, reviewer.roleId])
      const pending = await sessions.issue(adminId, { mfaSatisfied: false })
      const verified = await sessions.issue(adminId, { mfaSatisfied: true })
      await sessions.switchTenant(verified, north.id)
      expect((await sessions.verify(verified.token))?.tenantId).toBe(north.id)

      const reads = [
        ['/plans', undefined], [`/plans/${plan}`, { id: plan }], ['/tenants', undefined],
        [`/tenants/${south.id}`, { id: south.id }], [`/tenants/${south.id}/owner-invitation`, { pending: false }],
        ['/plugins', { items: [expect.objectContaining({ id: installedPlugin })] }],
        ['/jobs', { view: 'queues' }], ['/health', { status: 'ready' }], ['/audit-checks', { issueCount: 0 }],
        ['/ai/pricing', undefined], ['/ai/usage', undefined],
      ] as const
      const writes = [
        ['POST', '/plans'], ['PATCH', `/plans/${plan}`], ['POST', '/tenants'], ['PATCH', `/tenants/${south.id}`],
        ['POST', `/tenants/${south.id}/owner-invitation`], ['POST', `/plugins/${installedPlugin}/approve-permissions`],
        ['POST', `/jobs/${newId('job')}/retry`], ['PATCH', '/ai/pricing'], ['POST', '/sessions/revoke'], ['POST', '/accounts/reset-factors'],
      ] as const
      const request = (method: string, path: string, proof?: Session, csrf = proof?.csrfToken) => app.fetch(new Request(
        'https://wrongform.test/api/platform/v1' + path, { method, headers: proof ? {
          cookie: sessionCookies(proof).map(value => value.split(';', 1)[0]).join('; '),
          ...(csrf && { 'X-WF-CSRF': csrf }),
        } : {} },
      ))
      async function denied(method: string, path: string, status: number, code: string, proof?: Session, csrf?: string) {
        const response = await request(method, path, proof, csrf)
        expect(response.status, method + ' ' + path).toBe(status)
        expect(await response.json()).toMatchObject({ code })
      }
      const endpoints = [...reads.map(([path]) => ['GET', path] as const), ...writes]
      for (const [method, path] of endpoints) {
        await denied(method, path, 401, 'auth.unauthenticated')
        await denied(method, path, 403, 'auth.forbidden', pending)
        for (const { session } of [...north.members, ...south.members]) {
          await denied(method, path, 403, 'auth.forbidden', session)
        }
      }
      for (const [path, body] of reads) {
        const response = await request('GET', path, verified)
        const payload: unknown = await response.json()
        expect(response.status, path + ' ' + JSON.stringify(payload)).toBe(200)
        expect(response.headers.get('cache-control')).toBe('no-store')
        if (body) expect(payload).toMatchObject(body)
        if (path === '/tenants') {
          const page = v.object({ items: v.array(v.object({ id: v.string() })) }).parse(payload)
          expect(page.items.map(({ id }) => id).sort()).toEqual([north.id, south.id].sort())
        }
      }
      for (const [method, path] of writes) {
        await denied(method, path, 403, 'auth.csrf_invalid', verified, '')
        await denied(method, path, 403, 'auth.csrf_invalid', verified, pending.csrfToken)
      }
    } finally {
      try { await queue.close() } finally { await kernel.stop() }
    }
  })
})
