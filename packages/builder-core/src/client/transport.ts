import type { Result } from '@oxog/vld'
import type { RevisionedOp } from '../ops/transform.js'
import type { Transaction } from '../ops/types.js'

export interface BuilderHistory {
  readonly rev: number
  readonly items: readonly RevisionedOp[]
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

export interface TransportFailure {
  readonly code: 'offline' | 'resync_required'
}

export interface BuilderTransport {
  getOps(sinceRev: number, signal: AbortSignal): Promise<Result<BuilderHistory, TransportFailure>>
  submit(tx: Transaction, signal: AbortSignal): Promise<Result<BuilderReceipt, TransportFailure>>
  subscribe?(remoteChanged: () => void): () => void
}
