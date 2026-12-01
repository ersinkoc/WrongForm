import type { Result } from '@oxog/vld'
import type { FormSchema } from '@wrongform/schema'
import type { RevisionedOp } from '../ops/transform.js'
import type { Transaction } from '../ops/types.js'

export interface BuilderHistory {
  readonly rev: number
  readonly items: readonly RevisionedOp[]
}

export interface BuilderDraft {
  readonly schema: FormSchema
  readonly rev: number
}

export interface BuilderReceipt {
  readonly rev: number
  readonly applied: readonly RevisionedOp[]
  readonly rejected: readonly {
    readonly opId: string
    readonly code: string
    readonly path?: readonly (string | number)[]
  }[]
}

export type TransportFailure =
  | { readonly code: 'offline' | 'resync_required' | 'invalid_response' }
  | { readonly code: 'request_failed'; readonly status: number; readonly apiCode: string; readonly requestId?: string }

export interface BuilderTransport {
  getOps(sinceRev: number, signal: AbortSignal): Promise<Result<BuilderHistory, TransportFailure>>
  getDraft?(signal: AbortSignal): Promise<Result<BuilderDraft, TransportFailure>>
  submit(tx: Transaction, signal: AbortSignal): Promise<Result<BuilderReceipt, TransportFailure>>
  subscribe?(remoteChanged: () => void): () => void
}
