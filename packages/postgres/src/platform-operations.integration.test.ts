import {
  createIdentitySessions, createWrongformKernel, EventDeliveries, EventProcessor, newId, runCoreMigrations,
} from '@wrongform/kernel'
import { createHttpApp, createPlatformAuthenticator, createPlatformJobRoutes, sessionCookies, startServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('protects platform operations and atomically schedules a dead delivery', async () => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const administrator = newId('usr')
    const tenantUser = newId('usr')
    await pool.query(`INSERT INTO core.users (id, name, email, is_platform_admin) VALUES
      ($1, 'Platform', 'admin@example.test', true), ($2, 'Tenant', 'tenant@example.test', false)`, [administrator, tenantUser])
    const database = identityDatabase(pool, ['jobs', 'outbox'])
    const sessions = createIdentitySessions(database, { masterKey: new Uint8Array(32).fill(29) })
    const [platform, pending, regular] = await Promise.all([
      sessions.issue(administrator, { mfaSatisfied: true }), sessions.issue(administrator, { mfaSatisfied: false }), sessions.issue(tenantUser, { mfaSatisfied: false }),
    ])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], enabledPluginIds: () => new Set(),
      hookLogger: { warn() {}, error() {} } })
    const { consumers, outbox } = kernel.events
    if (!outbox) expect.unreachable('Missing outbox')
    const handled = vi.fn()
    const consumer = consumers.registerCore('tenant.updated', 'fixture', handled)
    const queue = new PostgresJobQueue(url, () => {})
    await queue.start()
    try {
      await queue.ensureQueue('aaa-fixture')
      await queue.ensureQueue(`evt.${consumer.id}`)
      // The test queue migrates with the setup connection. Outbox transactions use the platform role.
      await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
      const deliveries = new EventDeliveries(database, new EventProcessor(outbox, consumers), queue)
      const origin = { tenantId: null, actor: { kind: 'system' } as const, now: new Date(), requestId: newId('req') }
      const stored = await outbox.transaction(origin, tx => tx.emit('tenant.updated', { slug: 'fixture', planId: 'fixture' },
        { subject: { type: 'tenant', id: 'private-payload' } }))
      const [first, second] = [newId('job'), newId('job')].sort()
      if (!first || !second) expect.unreachable('Missing delivery ids')
      await pool.query(`INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status, event) VALUES
        ($1, NULL, $3, $4, 0, 10, 'dead', $5::jsonb), ($2, NULL, $6, $4, 0, 10, 'dead', $5::jsonb)`,
      [first, second, consumer.id, stored.id, { ...stored }, 'core.other'])
      let dependenciesReady = true
      const app = createHttpApp({ version: '1.0.0', readiness: {
        async postgres() { return (await pool.query('SELECT true AS ready'))[0]?.ready === true },
        migrations: () => dependenciesReady,
        criticalPlugins() { if (!dependenciesReady) throw new Error('private check diagnostic'); return true },
      }, security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
      routes: createPlatformJobRoutes({ kernel, deliveries, queue }) })
      const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
      const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}`
      const api = '/api/platform/v1'
      const jobs = `${api}/jobs`
      const retry = `${jobs}/${first}/retry`
      const health = `${api}/health`
      const cursor = (response: unknown) => {
        if (response && typeof response === 'object' && 'nextCursor' in response && typeof response.nextCursor === 'string') return response.nextCursor
        return expect.unreachable('Missing platform cursor')
      }
      function request(path: string, session = platform, method = 'GET', csrf = true) {
        return fetch(base + path, { method, headers: { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '),
          ...(csrf && { 'x-wf-csrf': session.csrfToken }) } })
      }
      try {
        for (const path of [health, jobs, `${jobs}?view=dead`]) {
          expect((await fetch(base + path)).status).toBe(401)
          expect((await request(path, pending)).status).toBe(403)
          expect((await request(path, regular)).status).toBe(403)
        }
        expect((await request(retry, pending, 'POST')).status).toBe(403)
        expect((await request(retry, platform, 'POST', false)).status).toBe(403)
        expect((await request(`${jobs}/invalid/retry`, platform, 'POST')).status).toBe(422)
        const ready = await request(health)
        expect(ready.status).toBe(200)
        expect(await ready.json()).toEqual({ status: 'ready', checks: { postgres: 'ready', migrations: 'ready', criticalPlugins: 'ready' } })
        dependenciesReady = false
        const degraded = await request(health)
        expect(degraded.status).toBe(503)
        expect(await degraded.json()).toEqual({ status: 'not_ready', checks: { postgres: 'ready', migrations: 'not_ready', criticalPlugins: 'not_ready' } })
        expect(await (await request('/readyz')).json()).toEqual({ status: 'not_ready' })

        const queues = await request(`${jobs}?limit=1`)
        expect(queues.headers.get('cache-control')).toBe('no-store')
        const queuePage: unknown = await queues.json()
        expect(queuePage).toMatchObject({ view: 'queues', items: [{ id: '__pgboss__send-it', paused: false, queued: 0, ready: 0, active: 0 }] })
        expect(await (await request(`${jobs}?cursor=${cursor(queuePage)}`)).json()).toMatchObject({ view: 'queues',
          items: [{ id: 'aaa-fixture' }, { id: `evt.${consumer.id}` }], nextCursor: null })
        expect((await request(`${jobs}?view=dead&cursor=${cursor(queuePage)}`)).status).toBe(422)
        const deadPage: unknown = await (await request(`${jobs}?view=dead&limit=1`)).json()
        expect(deadPage).toEqual({ view: 'dead', items: [{ id: second, tenantId: null, consumer: 'core.other', eventId: stored.id, attempt: 10 }], nextCursor: expect.any(String) })
        expect(await (await request(`${jobs}?view=dead&cursor=${cursor(deadPage)}`)).json()).toEqual({ view: 'dead',
          items: [{ id: first, tenantId: null, consumer: consumer.id, eventId: stored.id, attempt: 10 }], nextCursor: null })

        await pool.query(`ALTER TABLE core.outbox ADD CONSTRAINT fixture_retry_failure CHECK (type <> 'job.retry_requested') NOT VALID`)
        expect((await request(retry, platform, 'POST')).status).toBe(500)
        const state = () => pool.query('SELECT status, attempt, generation FROM core.event_deliveries WHERE id = $1', [first])
        expect(await state()).toEqual([{ status: 'dead', attempt: 10, generation: 0 }])
        await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_retry_failure')
        const results = await Promise.all([request(retry, platform, 'POST'), request(retry, platform, 'POST')])
        expect(results.map(result => result.status).sort()).toEqual([202, 404])
        expect(await state()).toEqual([{ status: 'retry_wait', attempt: 1, generation: 1 }])
        expect(await pool.query(`SELECT tenant_id, payload->'actor' AS actor, payload->'subject' AS subject, payload->'data' AS data
          FROM core.outbox WHERE type = 'job.retry_requested'`)).toEqual([
          { tenant_id: null, actor: { type: 'user', id: administrator }, subject: { type: 'job', id: first }, data: {} },
        ])
        expect(await deliveries.enqueueDue()).toBe(1)
        const stop = await queue.work(`evt.${consumer.id}`, async job => { await deliveries.handle(consumer.id, job.data, job.signal) })
        try {
          await vi.waitFor(async () => expect(await state()).toEqual([{ status: 'finished', attempt: 1, generation: 1 }]), { timeout: 5_000, interval: 30 })
          expect(handled).toHaveBeenCalledOnce()
        } finally { await stop() }
      } finally { await server.stop() }
    } finally { await queue.close() }
  })
}, 25_000)
