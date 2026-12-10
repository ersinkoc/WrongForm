import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { createIdentitySessions, createIdentityTotp, createRateLimiter, createWrongformKernel, newId,
  parsePluginManifest, runCoreMigrations, SecretKeyRing, systemRolePermissions } from '@wrongform/kernel'
import { createAiSettingsRoutes, createHttpApp, createSessionAuthenticator, createTotpRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { identityDatabase, installAuthPlugins, totpInstallation } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://wrongform.test'
const roles = ['owner', 'admin', 'editor', 'reviewer', 'viewer'] as const
const providerId = 'fixture-ai'
const provider = `${providerId}/chat`
const settings = '/ai/settings'
const connection = '/ai/connection'
const usage = '/ai/usage'
const startTotp = '/me/totp'
const name = { en: 'Fixture AI' }
const configuration = v.strictObject({ apiKey: v.string() })
const usagePeriod = v.object({ usage: v.object({ period: v.string() }) })
const enrollment = v.object({ secret: v.string(), uri: v.string() })

function revision(response: Response) {
  return { 'If-Match': response.headers.get('etag') ?? expect.unreachable('Expected the current revision') }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates organization AI administration from personal TOTP setup for every default role', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-ai-settings-roles-'))
  try {
    await installAuthPlugins(directory, [totpInstallation])
    await withTestDatabase(async ({ pool }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool)
      const masterKey = Buffer.alloc(32, 189)
      const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
      const kernel = await createWrongformKernel({ directory, database, plugins: [totpInstallation], secretKeys,
        corePackages: new Map([[totpInstallation.id, totpInstallation.package]]),
        totp: createIdentityTotp(database, { masterKey, secretKeys }), hookLogger: { warn() {}, error() {} } })
      try {
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,status,trust,manifest,approved_permissions)
          VALUES ($1,'1.0.0','installed','core',$2::jsonb,ARRAY['secrets'])`, [providerId,
          { displayName: name, secrets: [{ name: 'api-key', scope: 'tenant', label: { en: 'Key' } }] }])
        kernel.configurations.register(parsePluginManifest({ id: providerId, version: '1.0.0', engine: '*', trust: 'core',
          author: 'Fixture', license: 'MIT', displayName: name, description: name, entries: {}, integrity: {},
          configScope: 'tenant', config: { type: 'object' } }), v.strictObject({}))
        const calls: string[] = []
        const fixture = { name: 'chat', configSchema: configuration,
          async listModels(config: v.infer<typeof configuration>) {
            calls.push(config.apiKey)
            return [{ id: config.apiKey.replace(/-key$/u, '-model'), local: true }]
          },
          async *chat() { yield { type: 'done' } as const },
        }
        kernel.registries.aiProviders.registerForReload(providerId, fixture)
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [...createAiSettingsRoutes(kernel), ...createTotpRoutes(kernel)],
        })

        async function signIn(userId: string, tenantId: string) {
          const session = await sessions.issue(userId, { mfaSatisfied: false })
          await sessions.switchTenant(session, tenantId)
          const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
          const request = async (path: string, status: number, method = 'GET', body?: object, headers?: Record<string, string>) => {
            const response = await app.fetch(new Request(origin + '/api/v1' + path, { method,
              headers: { cookie, 'X-WF-CSRF': session.csrfToken, ...(body && { 'Content-Type': 'application/json' }), ...headers },
              ...(body && { body: JSON.stringify(body) }),
            }))
            expect(response.status, method + ' ' + path).toBe(status)
            return response
          }
          return { session, request }
        }

        async function seedOrganization(slug: string, tokens: number, limit: number) {
          const tenantId = newId('tnt')
          const model = `${slug}-model`
          const apiKey = `${slug}-key`
          await pool.query('INSERT INTO core.plans (id,name,limits) VALUES ($1,$1,$2)', [slug, { aiTokensPerMonth: limit }])
          await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$2,$2,'active')", [tenantId, slug])
          await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, providerId])
          const users = []
          for (const role of roles) {
            const userId = newId('usr')
            const roleId = newId('rol')
            await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, role, `${role}@${slug}.example.test`])
            await pool.query('INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,$3,$3,$4,true)',
              [roleId, tenantId, role, systemRolePermissions[role]])
            await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
              [newId('mem'), tenantId, userId, roleId])
            users.push({ role, userId, ...await signIn(userId, tenantId) })
          }
          const owner = users.find(user => user.role === 'owner') ?? expect.unreachable('Expected the owner')
          const initial = await owner.request(settings, 200)
          const { usage: { period } } = usagePeriod.parse(await initial.json())
          await pool.query(`INSERT INTO core.usage_counters (tenant_id,period,metric,value) VALUES ($1,$2,'ai_tokens',$3)`, [tenantId, period, tokens])
          await pool.query(`INSERT INTO core.ai_usage (id,tenant_id,feature,provider,model,request_id,period,reserved_input_tokens,
            reserved_output_tokens,input_tokens,output_tokens,status,usage_reported)
            VALUES ($1,$2,'builder.generate',$3,$4,'fixture',$5,$6,0,$6,0,'completed',true)`,
          [newId('aiu'), tenantId, provider, model, period, tokens])
          return { tenantId, period, tokens, limit, users, owner, initial: revision(initial), model, apiKey }
        }

        const north = await seedOrganization('north-config-ai', 17, 1000)
        const south = await seedOrganization('south-config-ai', 29, 2000)
        const seen = new Set<string>()
        for (const [current, foreign] of [[north, south], [south, north]] as const) {
          const selection = { provider, model: current.model }
          const input = { selection, apiKey: current.apiKey }
          const report = `${usage}/report?period=${current.period}&group=model`
          await current.owner.request(settings, 409, 'PATCH', input, foreign.initial)
          await current.owner.request(settings, 200, 'PATCH', input, current.initial)
          const otherScope = { 'X-WF-Tenant': foreign.tenantId }
          for (const { role, userId, session, request } of current.users) {
            const owner = role === 'owner'
            const read = owner || role === 'admin'
            const status = read ? 200 : 403
            const selected = await request(settings, status)
            const monthly = await request(usage, status)
            const breakdown = await request(report, status)
            const connected = await request(connection, owner ? 200 : 403, 'POST')
            if (read) {
              const content = await selected.text()
              expect(JSON.parse(content)).toMatchObject({ selection, providers: [{ id: provider, key: 'set' }] })
              expect(content.includes(current.apiKey)).toBe(false)
              expect(await monthly.json()).toEqual({ period: current.period, usedTokens: String(current.tokens), limit: current.limit })
              expect(await breakdown.json()).toMatchObject({ total: { attempts: '1', inputTokens: String(current.tokens) },
                rows: [{ key: provider, model: current.model }] })
            }
            if (owner) expect(await connected.json()).toEqual({ models: [{ id: current.model, local: true }], selectedModelAvailable: true })
            else await request(settings, 403, 'PATCH', { selection: null }, current.initial)
            await request(report, 409, 'GET', undefined, otherScope)
            const first = await request(startTotp, 200, 'POST')
            expect(first.headers.get('cache-control')).toBe('no-store')
            const factor = enrollment.parse(await first.json())
            expect(factor.uri.startsWith('otpauth://totp/')).toBe(true)
            expect(seen.has(factor.secret)).toBe(false)
            seen.add(factor.secret)
            const continued = enrollment.parse(await (await request(startTotp, 200, 'POST')).json())
            expect(continued.secret === factor.secret).toBe(true)
            await request(startTotp, 403, 'POST', undefined, { 'X-WF-CSRF': foreign.owner.session.csrfToken })
            expect(await pool.query(`SELECT data->>'sessionId' AS session FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp'`,
              [userId])).toEqual([{ session: session.id }])
          }
        }
        expect(calls.map((value, index) => value === [north.apiKey, south.apiKey][index])).toEqual([true, true])
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 35_000)
