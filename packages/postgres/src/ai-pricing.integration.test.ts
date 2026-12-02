import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations } from '@wrongform/kernel'
import type { AiChatRequest } from '@wrongform/kernel'
import { createAiPriceRoutes, createAiQuota, createHttpApp, createPlatformAuthenticator, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const target = { provider: 'ai-openai/chat', model: 'gpt-6.2-sol' }
const request: AiChatRequest = { feature: 'builder.generate', messages: [{ role: 'user', content: 'Test form' }], stream: true }

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('authorizes and versions platform model rates without changing existing reservations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 62)
    const { database, tenantId, cookie: memberCookie } = await seedRealtimeForm(pool, masterKey)
    const sessions = createIdentitySessions(database, { masterKey })
    const administrator = newId('usr')
    await pool.query(`
      INSERT INTO core.users (id, name, email, is_platform_admin)
      VALUES ($1, 'Platform operator', 'platform-editor@example.test', true)
    `, [administrator])
    const platform = await sessions.issue(administrator, { mfaSatisfied: true })
    const cookie = sessionCookies(platform).map(item => item.split(';', 1)[0]).join('; ')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
        routes: createAiPriceRoutes(database, kernel),
      })
      const route = 'http://127.0.0.1/api/platform/v1/ai/pricing'
      const forbidden = await app.fetch(new Request(route, { headers: { cookie: memberCookie } }))
      expect(forbidden.status).toBe(403)
      const get = () => app.fetch(new Request(route, { headers: { cookie } }))
      const first = await get()
      expect(first.status).toBe(200)
      expect(await first.json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ ...target, source: 'reference' })]) })
      const tag = first.headers.get('etag') ?? expect.unreachable('Expected the rate catalog ETag')
      const quota = createAiQuota(database)
      const reserve = () => quota.reserve({ tenantId, requestId: newId('req') }, target, request)
      const initial = await reserve()
      const input = { ...target, inputMicrosPerMillion: '3000000', outputMicrosPerMillion: '5000000' }
      const update = () => app.fetch(new Request(route, { method: 'PATCH', headers: {
        cookie, 'If-Match': tag, 'Content-Type': 'application/json', 'X-WF-CSRF': platform.csrfToken,
      }, body: JSON.stringify(input) }))
      const updated = await update()
      expect(updated.status).toBe(200)
      expect(updated.headers.get('etag')).not.toBe(tag)
      expect(await updated.json()).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ ...input, source: 'platform' })]) })
      expect((await update()).status).toBe(409)
      const latest = await reserve()
      const completed = { status: 'completed', usage: { inputTokens: 2, outputTokens: 3 } } as const
      await latest.settle(completed)
      await initial.settle(completed)
      expect(await pool.query('SELECT cost_micros::text AS cost, priced FROM core.ai_usage WHERE tenant_id = $1 ORDER BY id', [tenantId]))
        .toEqual([{ cost: '34', priced: true }, { cost: '21', priced: true }])
      expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE type = 'ai.pricing_updated'"))
        .toEqual([{ data: input }])
      await expect(database.withTenant(tenantId, sql => sql.query("UPDATE core.ai_pricing SET overrides = '[]'")))
        .rejects.toMatchObject({ code: '42501' })
    } finally { await kernel.stop() }
  })
}, 25_000)
