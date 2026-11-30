import type { SqlExecutor } from '../db/pools.js'

export type JobPayload = Readonly<Record<string, unknown>>

export interface TransactionalJobQueue {
  enqueueBatch(name: string, jobs: readonly JobPayload[], transaction: SqlExecutor): Promise<void>
}

export interface JobExecution {
  readonly id: string
  readonly data: unknown
  readonly signal: AbortSignal
}

export type QueueJobHandler = (job: JobExecution) => Promise<void>

export interface WorkerJobQueue {
  ensureQueue(name: string): Promise<void>
  work(name: string, handler: QueueJobHandler): Promise<() => Promise<void>>
}
