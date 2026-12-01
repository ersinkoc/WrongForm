import type { Result } from '@oxog/vld'
import { newId } from '@wrongform/schema'
import type { FormSchema, NodeId } from '@wrongform/schema'
import { apply } from '../ops/apply.js'
import { rebase } from '../ops/transform.js'
import type { NodeRegistry, Op, OpEnvelope, Transaction } from '../ops/types.js'
import { activeSelection, changeSelection } from './selection.js'
import type { SelectionMode } from './selection.js'
import type { BuilderHistory, BuilderReceipt, BuilderTransport, TransportFailure } from './transport.js'

export interface BuilderSnapshot {
  readonly schema: FormSchema
  readonly rev: number
  readonly pending: readonly Transaction[]
  readonly selection: readonly NodeId[]
}

export type BuilderRejection = BuilderReceipt['rejected'][number] & {
  readonly txId: string
}

export interface BuilderStoreOptions {
  readonly schema: FormSchema
  readonly rev: number
  readonly registry?: NodeRegistry
  readonly onRejected?: (rejection: BuilderRejection) => void
  readonly onSyncError?: (error: TransportFailure) => void
}

export interface DispatchOptions {
  readonly label?: string
  readonly source?: Transaction['source']
}

export interface BuilderStore {
  getSnapshot(): BuilderSnapshot
  dispatch(ops: readonly Op[], options?: DispatchOptions): void
  select(ids: readonly NodeId[], mode?: SelectionMode): void
  subscribe(listener: () => void): () => void
  connect(transport: BuilderTransport): () => void
  disconnect(): void
}

interface Connection {
  readonly transport: BuilderTransport
  readonly abort: AbortController
  pull: boolean
  running: boolean
  unsubscribe?: () => void
}

class SyncFailure extends Error {
  constructor(readonly failure: TransportFailure) {
    super(failure.code)
  }
}

function resync(): never {
  throw new SyncFailure({ code: 'resync_required' })
}

function unwrap<T>(result: Result<T, TransportFailure>): T {
  if (!result.success) throw new SyncFailure(result.error)
  return result.data
}

function verifyReceipt(tx: Transaction, currentRev: number, receipt: BuilderReceipt) {
  if (!Number.isSafeInteger(receipt.rev) || receipt.rev < currentRev
      || (receipt.applied.length > 0 && receipt.rejected.length > 0)) resync()
  const submittedIds = new Set(tx.ops.map(op => op.opId))
  const before = receipt.rev - receipt.applied.length
  for (const [index, item] of receipt.applied.entries()) {
    if (item.txId !== tx.txId || item.rev !== before + index + 1 || item.rev <= currentRev || !submittedIds.delete(item.opId)) resync()
  }
  if (receipt.rejected.some(item => !submittedIds.has(item.opId))) resync()
}

export function createBuilderStore({ schema, rev, registry, onRejected, onSyncError }: BuilderStoreOptions): BuilderStore {
  let confirmed = schema
  let snapshot: BuilderSnapshot = { schema, rev, pending: [], selection: [] }
  const listeners = new Set<() => void>()
  let connection: Connection | undefined
  let inFlight: Transaction | undefined

  function publish(next: BuilderSnapshot) {
    snapshot = next
    for (const listener of listeners) listener()
  }

  function disconnect() {
    const previous = connection
    connection = undefined
    previous?.abort.abort()
    previous?.unsubscribe?.()
  }

  function reconcile(history: BuilderHistory, receipt?: BuilderReceipt, submitted?: Transaction) {
    if (history.rev !== snapshot.rev + history.items.length) resync()
    if (!submitted && history.rev === snapshot.rev) return
    if (receipt && submitted) {
      const echoed = history.items.filter(item => item.txId === submitted.txId)
      if (history.rev < receipt.rev || echoed.length !== receipt.applied.length
          || echoed.some((item, index) => item.rev !== receipt.applied[index]?.rev || item.opId !== receipt.applied[index]?.opId)) resync()
    }
    const settled = submitted ? [submitted.txId] : undefined
    const rebased = rebase(confirmed, snapshot.rev, snapshot.pending, history.items, registry, settled)
    if (!rebased.success) resync()
    confirmed = rebased.data.confirmed
    if (submitted) inFlight = undefined
    publish({
      schema: rebased.data.schema, rev: rebased.data.revision, pending: rebased.data.pending,
      selection: activeSelection(rebased.data.schema, snapshot.selection),
    })
    for (const rejected of rebased.data.rejected) {
      const { txId, opId, error: { code, path } } = rejected
      onRejected?.({ txId, opId, code, ...(path && { path }) })
    }
    if (receipt && submitted) {
      for (const rejected of receipt.rejected) onRejected?.({ ...rejected, txId: submitted.txId })
    }
  }

  async function synchronize(link: Connection) {
    const { transport, abort: { signal } } = link
    while (connection === link) {
      if (link.pull && !inFlight) {
        link.pull = false
        const history = await transport.getOps(snapshot.rev, signal)
        if (connection !== link) return
        reconcile(unwrap(history))
      }
      if (connection !== link) return
      if (!inFlight) {
        const head = snapshot.pending[0]
        if (!head) return
        inFlight = structuredClone(head)
      }
      const tx = inFlight
      const reply = await transport.submit(structuredClone(tx), signal)
      if (connection !== link) return
      const receipt = unwrap(reply)
      verifyReceipt(tx, snapshot.rev, receipt)
      const history = receipt.rev === snapshot.rev + receipt.applied.length
        ? { rev: receipt.rev, items: receipt.applied }
        : unwrap(await transport.getOps(snapshot.rev, signal))
      if (connection !== link) return
      reconcile(history, receipt, tx)
    }
  }

  function failed(link: Connection, error: unknown) {
    if (connection !== link) return
    disconnect()
    onSyncError?.(error instanceof SyncFailure ? error.failure : { code: 'offline' })
  }

  function schedule(link = connection) {
    if (!link || link.running) return
    link.running = true
    void synchronize(link).catch(error => failed(link, error)).finally(() => {
      link.running = false
      if (connection === link && (link.pull || inFlight || snapshot.pending.length > 0)) schedule(link)
    })
  }

  return {
    getSnapshot: () => snapshot,
    dispatch(ops, { label, source = 'user' } = {}) {
      if (!ops.length) return
      const txId = newId('tx')
      let updated = snapshot.schema
      const envelopes: OpEnvelope[] = []
      for (const op of ops) {
        const opId = newId('op')
        let captured: Op
        try {
          captured = structuredClone(op)
        } catch {
          onRejected?.({ txId, opId, code: 'invalid_op' })
          return
        }
        const result = apply(updated, captured, registry)
        if (!result.success) {
          const { code, path } = result.error
          onRejected?.({ txId, opId, code, ...(path && { path }) })
          return
        }
        updated = result.data.schema
        envelopes.push({ opId, op: captured })
      }
      const tx: Transaction = { txId, baseRev: snapshot.rev, source, ops: envelopes, ...(label !== undefined && { label }) }
      publish({ ...snapshot, schema: updated, pending: [...snapshot.pending, tx], selection: activeSelection(updated, snapshot.selection) })
      schedule()
    },
    select(ids, mode = 'replace') {
      const selection = changeSelection(snapshot.schema, snapshot.selection, ids, mode)
      if (selection.length === snapshot.selection.length && selection.every((id, index) => id === snapshot.selection[index])) return
      publish({ ...snapshot, selection })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    connect(transport) {
      disconnect()
      const link: Connection = { transport, abort: new AbortController(), pull: true, running: false }
      connection = link
      try {
        const unsubscribe = transport.subscribe?.(() => {
          if (connection !== link) return
          link.pull = true
          schedule(link)
        })
        if (unsubscribe) link.unsubscribe = unsubscribe
        schedule(link)
      } catch (error) {
        failed(link, error)
      }
      return () => {
        if (connection === link) disconnect()
      }
    },
    disconnect,
  }
}
