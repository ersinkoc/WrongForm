import { expect, test } from 'vitest'
import { analyticsRetentionSettings, startAnalyticsEventRetentionWorker } from './retention.js'

type Executor = {
  query(statement: string, parameters?: readonly unknown[]): Promise<readonly Record<string, unknown>[]>
}
type Job = { readonly data: unknown; readonly signal: AbortSignal }

const firstTenant = 'tnt_AAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const secondTenant = 'tnt_BBBBBBBBBBBBBBBBBBBBBBBBBBBB'

function createQueue() {
  const ensured: string[] = []
  const crons: Array<readonly [string, string | null, 'plugin' | 'core']> = []
  let handler: ((job: Job) => Promise<void>) | undefined
  const queue = {
    async ensureQueue(name: string): Promise<void> {
      ensured.push(name)
    },
    async configureCron(name: string, cron: string | null, scope: 'plugin' | 'core'): Promise<void> {
      crons.push([name, cron, scope] as const)
    },
    async work(_name: string, run: (job: Job) => Promise<void>): Promise<() => Promise<void>> {
      handler = run
      return async () => {}
    },
  }
  return { queue, ensured, crons, handler: (): ((job: Job) => Promise<void>) | undefined => handler }
}

function createFixture(tenantBatches: ReadonlyArray<readonly string[]>,
  purgeResults: ReadonlyArray<readonly { readonly day: string; readonly deleted: number }[]>,
  failingTenants: ReadonlySet<string> = new Set<string>()) {
  const pendingTenants = [...tenantBatches]
  const pendingPurges = purgeResults.flatMap(results => [...results])
  const queries: Array<{ statement: string; parameters: readonly unknown[] }> = []
  const tenantsSeen: string[] = []
  const routedTenants: string[] = []
  const executor = {
    async query(statement: string, parameters?: readonly unknown[]): Promise<readonly Record<string, unknown>[]> {
      queries.push({ statement, parameters: parameters ?? [] })
      if (statement.includes('core.tenants')) return (pendingTenants.shift() ?? []).map(id => ({ id }))
      const organization = parameters?.[0]
      if (typeof organization === 'string' && failingTenants.has(organization)) throw new Error('simulated purge failure')
      const next = pendingPurges.shift()
      return next === undefined ? [] : [next]
    },
  }
  const database = {
    async withPlatform<Value>(_operation: string, run: (sql: Executor) => Promise<Value>): Promise<Value> {
      return run(executor)
    },
    async withTenant<Value>(tenantId: string, run: (authority: Executor) => Promise<Value>): Promise<Value> {
      tenantsSeen.push(tenantId)
      return run(executor)
    },
  }
  const content = {
    async write<Value>(tenantId: string, _authority: Executor, run: (sql: Executor) => Promise<Value>): Promise<Value> {
      routedTenants.push(tenantId)
      return run(executor)
    },
  }
  return { database, content, queries, tenantsSeen, routedTenants }
}

test('defaults raw event retention to disabled when the installation opt-in is not configured', () => {
  expect(analyticsRetentionSettings.parse({})).toEqual({ enabled: false })
  expect(analyticsRetentionSettings.parse({ enabled: true })).toEqual({ enabled: true })
  expect(analyticsRetentionSettings.safeParse({ enabled: 'yes' }).success).toBe(false)
  expect(analyticsRetentionSettings.safeParse({ enabled: true, extra: true }).success).toBe(false)
})

test('clears the nightly schedule and starts no worker when retention is not opted in', async () => {
  const { queue, ensured, crons, handler } = createQueue()
  const stop = await startAnalyticsEventRetentionWorker(queue, createFixture([], []).database, false)
  expect(crons).toEqual([['core.analytics.retention', null, 'core']])
  expect(ensured).toEqual([])
  expect(handler()).toBeUndefined()
  await stop()
})

test('registers the nightly retention worker on the shared schedule when opted in', async () => {
  const { queue, ensured, crons, handler } = createQueue()
  const stop = await startAnalyticsEventRetentionWorker(queue, createFixture([[]], []).database, true)
  expect(ensured).toEqual(['core.analytics.retention'])
  expect(crons).toEqual([['core.analytics.retention', '40 3 * * *', 'core']])
  expect(handler()).toBeDefined()
  await stop()
})

test('purges bounded batches per organization and resumes across partial batches and days', async () => {
  const { queue, handler } = createQueue()
  const { database, queries } = createFixture([[firstTenant]], [
    [{ day: '2026-09-17', deleted: 1000 }, { day: '2026-09-17', deleted: 400 }, { day: '2026-08-22', deleted: 25 }],
  ])
  const stop = await startAnalyticsEventRetentionWorker(queue, database, true)
  const run = handler() ?? expect.unreachable('Missing retention handler')
  const expectedCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10)
  await run({ data: { kind: 'cron' }, signal: new AbortController().signal })
  expect(queries.some(query => query.statement.includes('core.tenants'))).toBe(true)
  expect(queries.filter(query => query.statement.includes('purge_expired_events')).map(query => query.parameters)).toEqual([
    [firstTenant, expectedCutoff, 1000, null],
    [firstTenant, expectedCutoff, 1000, null],
    [firstTenant, expectedCutoff, 1000, '2026-09-17'],
    [firstTenant, expectedCutoff, 1000, '2026-08-22'],
  ])
  await stop()
})

test('routes each organization batch through the tenant content router when assigned', async () => {
  const { queue, handler } = createQueue()
  const { database, content, queries, routedTenants } = createFixture([[firstTenant]], [
    [{ day: '2026-08-22', deleted: 500 }],
  ])
  const stop = await startAnalyticsEventRetentionWorker(queue, database, true, content)
  const run = handler() ?? expect.unreachable('Missing retention handler')
  await run({ data: { kind: 'cron' }, signal: new AbortController().signal })
  expect(routedTenants).toEqual([firstTenant])
  expect(queries.filter(query => query.statement.includes('purge_expired_events')).map(query => query.parameters)).toEqual([
    [firstTenant, new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10), 1000, null],
    [firstTenant, new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10), 1000, '2026-08-22'],
  ])
  await stop()
})

test('continues remaining organizations after a failure and reports incomplete retention', async () => {
  const { queue, handler } = createQueue()
  const { database, tenantsSeen } = createFixture([[firstTenant, secondTenant]],
    [[{ day: '2026-08-22', deleted: 5 }]], new Set([firstTenant]))
  const stop = await startAnalyticsEventRetentionWorker(queue, database, true)
  const run = handler() ?? expect.unreachable('Missing retention handler')
  await expect(run({ data: { kind: 'cron' }, signal: new AbortController().signal }))
    .rejects.toThrow('Analytics event retention could not be completed for every organization')
  expect(tenantsSeen).toEqual([firstTenant, secondTenant])
  await stop()
})

test('rejects unexpected job payloads and aborted signals', async () => {
  const { queue, handler } = createQueue()
  const { database } = createFixture([], [])
  const stop = await startAnalyticsEventRetentionWorker(queue, database, true)
  const run = handler() ?? expect.unreachable('Missing retention handler')
  const aborted = new AbortController()
  aborted.abort()
  await expect(run({ data: { kind: 'other' }, signal: new AbortController().signal })).rejects.toThrow()
  await expect(run({ data: { kind: 'cron' }, signal: aborted.signal })).rejects.toThrow()
  await stop()
})
