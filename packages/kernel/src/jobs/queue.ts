import type { SqlExecutor } from '../db/pools.js'

export interface CronScheduleClock {
  nextCronOccurrence(cron: string, timeZone: string, from: Date): Date | undefined
}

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

export interface QueueStatus {
  readonly id: string
  readonly paused: boolean
  readonly queued: number
  readonly deferred: number
  readonly blocked: number
  readonly ready: number
  readonly active: number
  readonly failed: number
  readonly total: number
}

export interface InspectableJobQueue {
  listQueueStatus(after: string | null, limit: number): Promise<readonly QueueStatus[]>
}

export interface QueueSendOptions {
  readonly id?: string
  readonly deadLetter?: string
  readonly retryDelay?: number
  readonly heartbeatSeconds?: number
  readonly singletonKey: string
  readonly startAfter?: Date
  readonly retryLimit?: number
  readonly expireInSeconds?: number
}

export interface CronQueueJob extends Omit<QueueSendOptions, 'startAfter'> {
  readonly id: string
  readonly data: JobPayload
}

export interface PluginJobQueue extends Pick<WorkerJobQueue, 'work'> {
  ensurePluginQueue(name: string): Promise<void>
  send(name: string, data: JobPayload, options: QueueSendOptions): Promise<string | null>
  configureCron(name: string, cron: string | null, scope?: 'plugin' | 'core'): Promise<void>
  listCronQueues(): Promise<readonly string[]>
  writeCronJobs(name: string, jobs: readonly CronQueueJob[], transaction: SqlExecutor): Promise<void>
}
