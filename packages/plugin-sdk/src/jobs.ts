import type { v } from '@oxog/vld'

export interface JobContext {
  readonly id: string
  readonly tenantId: string | null
  readonly now: Date
  readonly signal: AbortSignal
}

export type JobHandler<Payload> = (payload: Payload, context: JobContext) => void | Promise<void>

export interface JobDefinitionOptions {
  readonly retryLimit?: number
  readonly expireInSeconds?: number
  readonly cron?: string
}

export interface EnqueueJobOptions {
  readonly startAfter?: Date
  readonly singletonKey?: string
}

export interface PluginJobContext {
  define<Payload>(
    name: string,
    schema: v.Schema<Payload, unknown, unknown>,
    handler: JobHandler<Payload>,
    options?: JobDefinitionOptions,
  ): void
  enqueue(name: string, payload: unknown, options?: EnqueueJobOptions): Promise<string>
}
