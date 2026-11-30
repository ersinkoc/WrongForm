import type { SqlExecutor } from '../db/pools.js'

export type JobPayload = Readonly<Record<string, unknown>>

export interface TransactionalJobQueue {
  enqueueBatch(name: string, jobs: readonly JobPayload[], transaction: SqlExecutor): Promise<void>
}
