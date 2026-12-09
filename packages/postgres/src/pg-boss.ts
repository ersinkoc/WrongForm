import { PgBoss } from 'pg-boss'
import type { JobInsert, Schedule } from 'pg-boss'
import postgres from 'postgres'
import type {
  CronQueueJob, CronScheduleClock, InspectableJobQueue, JobPayload, PluginJobQueue, QueueJobHandler, QueueSendOptions,
  SqlExecutor, SubscribeOutbox, TransactionalJobQueue, WorkerJobQueue,
} from '@wrongform/kernel'
import { databaseTransportUrl } from './database-transport.js'

const PLUGIN_CRON_KEY = 'wrongform-plugin'

export class PostgresJobQueue implements TransactionalJobQueue, WorkerJobQueue, PluginJobQueue, InspectableJobQueue, CronScheduleClock {
  readonly #boss: PgBoss

  constructor(connectionString: string, reportFailure: () => void) {
    this.#boss = new PgBoss({ connectionString: databaseTransportUrl(connectionString), schema: 'pgboss', createSchema: false })
    this.#boss.on('error', reportFailure)
  }

  async start(): Promise<void> {
    await this.#boss.start()
  }

  ensureQueue(name: string): Promise<void> {
    return this.#boss.createQueue(name)
  }

  ensurePluginQueue(name: string): Promise<void> {
    return this.#boss.createQueue(name, { policy: 'exclusive' })
  }

  async listQueueStatus(after: string | null, limit: number) {
    const queues = await this.#boss.getQueues(undefined, { limit, ...(after === null ? {} : { after }) })
    return queues.map(queue => ({
      id: queue.name, paused: queue.paused, queued: queue.queuedCount, deferred: queue.deferredCount, blocked: queue.blockedCount,
      ready: queue.readyCount, active: queue.activeCount, failed: queue.failedCount, total: queue.totalCount,
    }))
  }

  send(name: string, data: JobPayload, options: QueueSendOptions): Promise<string | null> {
    return this.#boss.send(name, data, options)
  }

  nextCronOccurrence(cron: string, timeZone: string, from: Date): Date | undefined {
    try { return this.#boss.previewSchedule(cron, { tz: timeZone, from, count: 1 })[0] } catch { return undefined }
  }

  configureCron(name: string, cron: string | null, scope: 'plugin' | 'core' = 'plugin'): Promise<void> {
    const key = scope === 'core' ? 'wrongform-core' : PLUGIN_CRON_KEY
    return cron === null
      ? this.#boss.unschedule(name, key)
      : this.#boss.schedule(name, cron, { kind: 'cron' }, { tz: 'UTC', key })
  }

  async listCronQueues(): Promise<readonly string[]> {
    const queues: string[] = []
    let after: Pick<Schedule, 'name' | 'key'> | undefined
    for (;;) {
      const rows = await this.#boss.getSchedules(undefined, undefined, { limit: 500, ...(after ? { after } : {}) })
      for (const row of rows) if (row.key === PLUGIN_CRON_KEY) queues.push(row.name)
      if (rows.length < 500) return queues
      after = rows.at(-1)
    }
  }

  async work(name: string, handler: QueueJobHandler): Promise<() => Promise<void>> {
    const id = await this.#boss.work<unknown, void>(name, { batchSize: 1, pollingIntervalSeconds: 1 }, async ([job]) => {
      if (job) await handler({ id: job.id, data: job.data, signal: job.signal })
    })
    let stopped: Promise<void> | undefined
    return () => stopped ??= this.#boss.offWork(name, { id, wait: true })
  }

  async enqueueBatch(name: string, jobs: readonly JobPayload[], transaction: SqlExecutor): Promise<void> {
    if (!jobs.length) return
    const inserted = await this.#insert(name, jobs.map(data => ({ data })), transaction)
    if (inserted?.length !== jobs.length) throw new Error('pg-boss did not enqueue the complete batch')
  }

  async writeCronJobs(name: string, jobs: readonly CronQueueJob[], transaction: SqlExecutor): Promise<void> {
    // The cron occurrence supplies stable job IDs. A replay can conflict with a stored job.
    if (jobs.length) await this.#insert(name, jobs, transaction)
  }

  #insert(name: string, jobs: readonly JobInsert[], transaction: SqlExecutor): Promise<string[] | null> {
    return this.#boss.insert(name, [...jobs], {
      returnId: true,
      db: {
        async executeSql(text, values = []) {
          // pg-boss bulk insert binds the job batch as JSON text.
          const parameters = values.map(value => {
            if (typeof value !== 'string') throw new Error('pg-boss bulk insert requires text parameters')
            return value
          })
          return { rows: [...await transaction.query(text, parameters)] }
        },
      },
    })
  }

  close(): Promise<void> {
    return this.#boss.stop({ graceful: true })
  }
}

export function postgresOutboxSubscriber(url: string): SubscribeOutbox {
  const subscribe = postgresSubscriber(url, 'wf_outbox')
  return wake => subscribe(wake, wake)
}

export function postgresRealtimeSubscriber(url: string) {
  return { drafts: postgresSubscriber(url, 'wf_form'), presence: postgresSubscriber(url, 'wf_presence'),
    notifications: postgresSubscriber(url, 'wf_notifications') }
}

function postgresSubscriber(url: string, channel: 'wf_outbox' | 'wf_form' | 'wf_presence' | 'wf_notifications') {
  const connection = databaseTransportUrl(url)
  return async (receive: (payload: string) => void, reconnect: () => void) => {
    const listener = postgres(connection, { max: 1 })
    try {
      const subscription = await listener.listen(channel, receive, reconnect)
      return async () => {
        try { await subscription.unlisten() } finally { await listener.end() }
      }
    } catch (error) {
      await listener.end()
      throw error
    }
  }
}
