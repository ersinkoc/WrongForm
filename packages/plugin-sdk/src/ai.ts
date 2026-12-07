import type { AiFeature } from '@wrongform/schema'
import type { EventData } from './events.js'
import type { VldSchema } from './types.js'

export type { AiFeature } from '@wrongform/schema'

export type AiContentPart =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly mime: 'image/png' | 'image/jpeg' | 'image/webp'; readonly data: Uint8Array }

export interface AiToolCall {
  readonly id: string
  readonly name: string
  readonly input: EventData
}

export type AiMessage =
  | { readonly role: 'system' | 'user'; readonly content: string | readonly AiContentPart[] }
  | { readonly role: 'assistant'; readonly content: string | readonly AiContentPart[]; readonly toolCalls?: readonly AiToolCall[] }
  | { readonly role: 'tool'; readonly toolCallId: string; readonly content: string }

export interface AiToolSpec {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
}

export interface AiResponseData {
  readonly values: EventData
  readonly sensitive: readonly (readonly (string | number)[])[]
}

export interface AiChatRequest {
  readonly feature: AiFeature
  readonly messages: readonly AiMessage[]
  readonly tools?: readonly AiToolSpec[]
  readonly toolChoice?: 'auto' | { readonly name: string }
  readonly responseFormat?: { readonly type: 'json_schema'; readonly schema: Readonly<Record<string, unknown>> }
  readonly maxOutputTokens?: number
  readonly stream: boolean
  readonly signal?: AbortSignal
  readonly responseData?: AiResponseData
}

export type AiChunk =
  | { readonly type: 'text'; readonly delta: string }
  | { readonly type: 'toolCall'; readonly id: string; readonly name?: string; readonly inputDelta: string }
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'done' }

export interface AiModelInfo {
  readonly id: string
  readonly contextTokens?: number
  readonly vision?: boolean
  readonly tools?: boolean
  readonly jsonSchema?: boolean
  readonly local: boolean
}

export class AiProviderHttpError extends Error {
  readonly code = 'ai.provider_http_error'

  constructor(readonly status: number, message: string) {
    super(message)
    this.name = 'AiProviderHttpError'
  }
}

export interface AiProviderDef<Config = unknown> {
  readonly name: string
  readonly configSchema: VldSchema<Config>
  listModels(config: NoInfer<Config>, signal?: AbortSignal): Promise<readonly AiModelInfo[]>
  chat(config: NoInfer<Config>, request: Omit<AiChatRequest, 'responseData'> & { readonly model: string }): AsyncIterable<AiChunk>
}

export interface OllamaTransport {
  listModels(signal?: AbortSignal): Promise<Response>
  inspectModel(model: string, signal?: AbortSignal): Promise<Response>
  chat(payload: Readonly<Record<string, unknown>>, options: { readonly stream: boolean; readonly signal?: AbortSignal }): Promise<Response>
}

export interface AiFacade {
  chat(request: AiChatRequest): AsyncIterable<AiChunk>
}
