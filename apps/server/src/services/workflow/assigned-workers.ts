import { setTimeout } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { connectAssignedTenantDatabase, databaseTargetRefSchema, tenantIdSchema } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePools, PluginJobQueue, SubscribeOutbox, TransactionalJobQueue, WorkerJobQueue, WrongformConfig } from '@wrongform/kernel'

const prefix = 'dedicated:'
const scanIntervalMs = 1_000
const assignments = v.array(v.strictObject({ tenantId: tenantIdSchema, reference: databaseTargetRefSchema }))
type Assignment = v.infer<typeof assignments>[number]
type Stop = () => Promise<void>

type TargetQueue = WorkerJobQueue & TransactionalJobQueue & Pick<PluginJobQueue, 'send' | 'configureCron'>

export interface AssignedTenantQueues {
  readonly driver: DatabaseDriver
  subscribe(platformUrl: string): SubscribeOutbox
  queue(platformUrl: string): TargetQueue & { start(): Promise<void>; close(): Promise<void> }
}

export function startAssignedTenantWorkers(primary: DatabasePools, targets: NonNullable<WrongformConfig['databaseTargets']>,
  infrastructure: AssignedTenantQueues, startWorker: (database: DatabasePools, queue: TargetQueue, subscribe: SubscribeOutbox, assignment: Assignment) =>
    Promise<Stop>, report: (stage: 'assignment' | 'open' | 'close') => void): Stop {
  const shutdown = new AbortController()
  const active = new Map<string, { tenantId: string; stop: Stop }>()
  const configured = Object.keys(targets).map(reference => prefix + reference)

  async function reconcile() {
    const desired = await primary.withPlatform('tenancy', async sql => assignments.parse(await sql.query(`
      SELECT id AS "tenantId", substr(db_target, $2::integer) AS reference FROM core.tenants
      WHERE status = 'active' AND db_target = ANY($1::text[])
    `, [configured, prefix.length + 1])))
    const byReference = new Map(desired.map(({ reference, tenantId }) => [reference, tenantId]))
    for (const [reference, worker] of active) {
      if (byReference.get(reference) === worker.tenantId) continue
      active.delete(reference)
      try { await worker.stop() } catch { report('close') }
    }
    await Promise.all(desired.map(async assignment => {
      const { tenantId, reference } = assignment
      const config = targets[reference]
      if (!config || active.has(reference) || shutdown.signal.aborted) return
      try {
        const database = await connectAssignedTenantDatabase(primary, tenantId, reference, targets, infrastructure.driver)
        try {
          const queue = infrastructure.queue(config.platformUrl)
          try {
            await queue.start()
            const stop = await startWorker(database, queue, infrastructure.subscribe(config.platformUrl), assignment)
            active.set(reference, { tenantId, stop: async () => {
              try { await stop() } finally { try { await queue.close() } finally { await database.close() } }
            } })
          } catch (error) { await queue.close(); throw error }
        } catch (error) { await database.close(); throw error }
      } catch { report('open') }
    }))
  }

  const poll = (async () => {
    while (!shutdown.signal.aborted) {
      try { await reconcile() } catch { report('assignment') }
      await setTimeout(scanIntervalMs, undefined, { signal: shutdown.signal }).catch(() => undefined)
    }
  })()
  let stopping: Promise<void> | undefined
  return () => stopping ??= (async () => {
    shutdown.abort()
    await poll
    const results = await Promise.allSettled([...active.values()].map(worker => worker.stop()))
    active.clear()
    const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
    if (failures.length) throw new AggregateError(failures, 'Assigned workflow worker shutdown failed')
  })()
}
