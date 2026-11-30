import { v } from '@oxog/vld'
import {
  createRegistryCatalog, createServerContext, newId, parsePluginManifest, PluginJobs,
  RequestContextStore, runCoreMigrations, ServiceRegistry,
} from '@wrongform/kernel'
import type { DatabasePools, PluginJobQueue, RequestContext } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { PostgresJobQueue } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')(
  'runs tenant-scoped SDK jobs and deduplicates a repeated cron delivery in PostgreSQL',
  async () => withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const pluginId = 'job-example'
    const first = newId('tnt')
    const second = newId('tnt')
    const inactive = newId('tnt')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('development', 'Development', '{}')")
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
      VALUES ($1, '1.0.0', 'platform', '{}', 'installed')`, [pluginId])
    for (const [id, slug, status] of [[first, 'first', 'active'], [second, 'second', 'active'], [inactive, 'inactive', 'suspended']] as const) {
      await pool.query("INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES ($1, $2, $2, $3, 'development')", [id, slug, status])
      await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)', [id, pluginId])
    }
    const enabled = (tenant: string) => new Set(tenant === inactive ? [] : [pluginId])
    const db: DatabasePools = {
      async withTenant() { throw new Error('Expected a platform cron scan') },
      withPlatform(_operation, run) { return pool.transaction(run) },
      close: () => pool.close(),
    }
    const queue = new PostgresJobQueue(url, () => {})
    await queue.start()
    try {
      const replay: PluginJobQueue = {
        ensurePluginQueue: queue.ensurePluginQueue.bind(queue),
        send: queue.send.bind(queue),
        configureCron: queue.configureCron.bind(queue),
        listCronQueues: queue.listCronQueues.bind(queue),
        writeCronJobs: queue.writeCronJobs.bind(queue),
        work: (name, run) => queue.work(name, async job => {
          await run(job)
          const data = job.data
          if (data && typeof data === 'object' && 'kind' in data && data.kind === 'cron') await run(job)
        }),
      }
      let tick: string | null = null
      const requests = new RequestContextStore()
      const registries = createRegistryCatalog(enabled)
      const jobs = new PluginJobs(registries.jobs, requests, enabled, replay, db)
      const manifest = parsePluginManifest({
        id: pluginId, version: '1.0.0', engine: '*', trust: 'platform', author: 'WrongForm', license: 'MIT',
        displayName: { en: 'Test' }, description: { en: 'Fixture' }, entries: {}, integrity: {},
        contributes: ['jobs'], permissions: ['jobs'],
      })
      const session = createServerContext(manifest, registries, new ServiceRegistry(), { jobs, approvedPermissions: new Set(['jobs']) })
      const facade = session.context.jobs ?? expect.unreachable('Expected SDK job facade')
      const handlers = vi.fn()
      facade.define('collect', v.strictObject({ value: v.string().default('7').transform(Number) }),
        (input, ctx) => {
          handlers(input.value, ctx.tenantId, requests.require().requestId)
        }, { cron: '0 6 * * *', retryLimit: 4, expireInSeconds: 30 })
      session.seal()
      await jobs.startWorker(() => {})
      try {
        const scope = (tenantId: string): RequestContext => ({
          tenantId, requestId: newId('req'), actor: { kind: 'system' }, permissions: { tenant: new Set(), workspaces: new Map() },
          now: new Date(), locale: 'en',
        })
        const startAfter = new Date(Date.now() + 30_000)
        const delayed = await requests.run(scope(first), () => facade.enqueue('collect', { value: '5' }, { singletonKey: 'same', startAfter }))
        await expect(requests.run(scope(first), () => facade.enqueue('collect', {}, { singletonKey: 'same', startAfter })))
          .rejects.toMatchObject({ code: 'conflict.job_singleton' })
        await expect(requests.run(scope(second), () => facade.enqueue('collect', {}, { singletonKey: 'same', startAfter })))
          .resolves.not.toBe(delayed)
        expect(await pool.query(`SELECT extract(epoch FROM start_after)::float8 AS start_after,
          retry_limit, expire_seconds FROM pgboss.job WHERE id = $1`, [delayed]))
          .toEqual([{ start_after: startAfter.getTime() / 1_000, retry_limit: 4, expire_seconds: 30 }])

        const direct = scope(first)
        await requests.run(direct, () => facade.enqueue('collect', { value: '42' }))
        const [schedule] = await pool.query('SELECT data, cron, timezone FROM pgboss.schedule WHERE name = $1', [`${pluginId}.collect`])
        expect(schedule).toEqual({ data: { kind: 'cron' }, cron: '0 6 * * *', timezone: 'UTC' })
        tick = await queue.send(`${pluginId}.collect`, { kind: 'cron' }, { singletonKey: 'fixture-tick' })
        expect(tick).toEqual(expect.any(String))
        await vi.waitFor(() => expect(handlers).toHaveBeenCalledTimes(3), { timeout: 12_000, interval: 50 })
        expect(handlers.mock.calls).toEqual(expect.arrayContaining([[42, first, direct.requestId], [7, first, tick], [7, second, tick]]))
        expect((await pool.query("SELECT count(*)::int AS count FROM pgboss.job WHERE data->>'requestId' = $1", [tick]))[0]?.count).toBe(2)
      } finally {
        await jobs.stopWorker()
      }
    } finally {
      await queue.close()
    }
  }),
  30_000,
)
