import type { v } from '@oxog/vld'

export interface EventSubject {
  readonly type: string
  readonly id: string
}

export interface EventEnvelope<Data = unknown> {
  readonly id: string
  readonly type: string
  readonly version: number
  readonly tenantId: string | null
  readonly occurredAt: string
  readonly actor: {
    readonly type: 'user' | 'respondent' | 'apiKey' | 'system' | 'plugin'
    readonly id: string | null
  }
  readonly subject: EventSubject
  readonly data: Data
  readonly correlationId: string
  readonly causationId?: string
}

export type EventData = null | boolean | number | string | readonly EventData[] | { readonly [key: string]: EventData }


export interface EventHandlerContext {
  readonly tenantId: string | null
  readonly now: Date
  readonly signal: AbortSignal
}

export type EventHandler = (event: EventEnvelope, context: EventHandlerContext) => void | Promise<void>

export interface PluginEventContext {
  on(pattern: string, handler: EventHandler, options: { readonly consumer: string }): void
  define(name: string, version: number, schema: v.Schema<unknown, unknown, unknown>): void
  emit(name: string, data: unknown, options: { readonly subject: EventSubject; readonly tenantId?: string }): Promise<void>
}

export interface PluginAuditContext {
  captureCoreEvents(): void
}
