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
