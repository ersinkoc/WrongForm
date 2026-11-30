import { PgBoss } from 'pg-boss'
import postgres from 'postgres'
import type { JobPayload, QueueJobHandler, SqlExecutor, SubscribeOutbox, TransactionalJobQueue, WorkerJobQueue } from '@wrongform/kernel'

export class PostgresJobQueue implements TransactionalJobQueue, WorkerJobQueue {
  readonly #boss: PgBoss

  constructor(connectionString: string, reportFailure: () => void) {
    this.#boss = new PgBoss({ connectionString, schema: 'pgboss', createSchema: false })
    this.#boss.on('error', reportFailure)
  }

  async start(): Promise<void> {
    await this.#boss.start()
  }

  ensureQueue(name: string): Promise<void> {
    return this.#boss.createQueue(name)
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
    const inserted = await this.#boss.insert(name, jobs.map(data => ({ data })), {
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
    if (inserted?.length !== jobs.length) throw new Error('pg-boss did not enqueue the complete batch')
  }

  close(): Promise<void> {
    return this.#boss.stop({ graceful: true })
  }
}

export function postgresOutboxSubscriber(url: string): SubscribeOutbox {
  return async wake => {
    const listener = postgres(url, { max: 1 })
    try {
      const subscription = await listener.listen('wf_outbox', wake, wake)
      return async () => {
        try { await subscription.unlisten() } finally { await listener.end() }
      }
    } catch (error) {
      await listener.end()
      throw error
    }
  }
}
