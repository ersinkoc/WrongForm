import type { Result } from '@oxog/vld'
import { newId } from '@wrongform/schema'
import type { FormSchema, NodeId } from '@wrongform/schema'
import { apply, nodePosition } from '../ops/apply.js'
import { transactionSchema } from '../ops/schemas.js'
import { rebase } from '../ops/transform.js'
import type { NodeRegistry, Op, OpEnvelope, ParentRef, Transaction } from '../ops/types.js'
import { copyNodes, pasteNodes } from './clipboard.js'
import type { ClipboardPayload } from './clipboard.js'
import { draftRequestSchema, MAX_DRAFT_LABEL_LENGTH } from './draft-protocol.js'
import { createBuilderHistory } from './history.js'
import type { BuilderHistoryConflict, HistoryDirection } from './history.js'
import { activeSelection, changeSelection } from './selection.js'
import type { SelectionMode } from './selection.js'
import type { BuilderDraft, BuilderHistory, BuilderReceipt, BuilderTransport, TransportFailure } from './transport.js'

export interface BuilderRecovery extends BuilderDraft {
  readonly pending: readonly Transaction[]
  readonly uncertainTxId?: string
}

export interface BuilderSnapshot extends BuilderDraft {
  readonly pending: readonly Transaction[]
  readonly selection: readonly NodeId[]
  readonly recovery: readonly BuilderRecovery[]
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
  readonly onHistoryConflict?: (conflict: BuilderHistoryConflict) => void
}

export interface DispatchOptions {
  readonly label?: string
  readonly source?: Transaction['source']
  readonly mode?: 'exact'
}

export interface PasteOptions extends DispatchOptions {
  readonly selectInserted?: boolean
}

export type AiProposalSettled = (receipt: BuilderReceipt | undefined) => void

export interface BuilderStore {
  getSnapshot(): BuilderSnapshot
  dispatch(ops: readonly Op[], options?: DispatchOptions): void
  submitAiProposal(transaction: Transaction, onSettled?: AiProposalSettled): boolean
  canUndo(): boolean
  canRedo(): boolean
  undo(): void
  redo(): void
  select(ids: readonly NodeId[], mode?: SelectionMode): void
  copy(): ClipboardPayload
  paste(payload: ClipboardPayload, target: ParentRef, index: number, options?: PasteOptions): void
  duplicate(nodeId: NodeId, options?: DispatchOptions): void
  subscribe(listener: () => void): () => void
  connect(transport: BuilderTransport): () => void
  disconnect(): void
}

interface Connection {
  readonly transport: BuilderTransport
  readonly abort: AbortController
  pull: boolean
  running: boolean
  waiting: boolean
  unsubscribe?: () => void
}

interface Submission {
  readonly tx: Transaction
  readonly waitForReceipt?: true
  readonly onSettled?: AiProposalSettled
  receipt?: BuilderReceipt
  uncommitted?: boolean
}

type HistoryChange = Omit<BuilderHistoryConflict, 'applied'>

interface Compensation extends HistoryChange {
  readonly submissionId: string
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

function failureOf(error: unknown): TransportFailure {
  return error instanceof SyncFailure ? error.failure : { code: 'offline' }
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

export function createBuilderStore({ schema, rev, registry, onRejected, onSyncError, onHistoryConflict }: BuilderStoreOptions): BuilderStore {
  let confirmed = schema
  let snapshot: BuilderSnapshot = { schema, rev, pending: [], selection: [], recovery: [] }
  const listeners = new Set<() => void>()
  const commands = createBuilderHistory(registry)
  let connection: Connection | undefined
  let inFlight: Submission | undefined
  let compensation: Compensation | undefined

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
    const reviewed = inFlight?.waitForReceipt ? inFlight : undefined
    const optimistic = reviewed ? snapshot.pending.filter(tx => tx.txId !== reviewed.tx.txId) : snapshot.pending
    const rebased = rebase(confirmed, snapshot.rev, optimistic, history.items, registry, settled)
    if (!rebased.success) resync()
    commands.observe(confirmed, history.items, snapshot.pending, compensation && {
      txId: compensation.submissionId, direction: compensation.direction,
    })
    const active = compensation
    const finished = active && !rebased.data.pending.some(tx => tx.txId === active.submissionId) ? active : undefined
    if (finished) compensation = undefined
    confirmed = rebased.data.confirmed
    if (submitted) inFlight = undefined
    const pending = reviewed && reviewed.tx.txId !== submitted?.txId ? [reviewed.tx, ...rebased.data.pending] : rebased.data.pending
    publish({
      ...snapshot,
      schema: rebased.data.schema, rev: rebased.data.revision, pending,
      selection: activeSelection(rebased.data.schema, snapshot.selection),
    })
    for (const rejected of rebased.data.rejected) {
      const { txId, opId, error: { code, path } } = rejected
      onRejected?.({ txId, opId, code, ...(path && { path }) })
    }
    if (receipt && submitted) {
      for (const rejected of receipt.rejected) onRejected?.({ ...rejected, txId: submitted.txId })
    }
    if (reviewed && reviewed.tx.txId === submitted?.txId) reviewed.onSettled?.(receipt)
    if (finished?.skipped.length) {
      const { submissionId, ...conflict } = finished
      const applied = history.items.filter(item => item.txId === submissionId).length
      if (applied) onHistoryConflict?.({ ...conflict, applied })
    }
  }

  function recover(draft: BuilderDraft) {
    if (!Number.isSafeInteger(draft.rev) || draft.rev < 0) resync()
    const submission = inFlight
    const receipt = submission?.receipt
    const accepted = receipt && receipt.rev <= draft.rev ? submission : undefined
    const pending = accepted ? snapshot.pending.filter(tx => tx.txId !== accepted.tx.txId) : snapshot.pending
    const uncertainTxId = submission && !accepted && !submission.uncommitted ? submission.tx.txId : undefined
    const recovery = pending.length ? [...snapshot.recovery, {
      schema: snapshot.schema, rev: snapshot.rev, pending, ...(uncertainTxId && { uncertainTxId }),
    }] : snapshot.recovery
    confirmed = draft.schema
    inFlight = undefined
    compensation = undefined
    commands.reset()
    publish({ ...draft, pending: [], recovery, selection: activeSelection(draft.schema, snapshot.selection) })
    if (accepted?.receipt) {
      for (const rejected of accepted.receipt.rejected) onRejected?.({ ...rejected, txId: accepted.tx.txId })
    }
    submission?.onSettled?.(accepted?.receipt)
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
        inFlight = { tx: structuredClone(head) }
      }
      const submission = inFlight
      const { tx } = submission
      if (!submission.receipt) {
        submission.uncommitted = false
        const reply = await transport.submit(structuredClone(tx), signal)
        if (connection !== link) return
        if (!reply.success && reply.error.code === 'resync_required') submission.uncommitted = true
        const receipt = unwrap(reply)
        verifyReceipt(tx, snapshot.rev, receipt)
        submission.receipt = receipt
      }
      const receipt = submission.receipt
      const history = receipt.rev === snapshot.rev + receipt.applied.length
        ? { rev: receipt.rev, items: receipt.applied }
        : unwrap(await transport.getOps(snapshot.rev, signal))
      if (connection !== link) return
      reconcile(history, receipt, tx)
    }
  }

  async function failed(link: Connection, error: unknown) {
    if (connection !== link) return
    let failure = failureOf(error)
    if (failure.code === 'resync_required' && link.transport.getDraft) {
      try {
        const draft = await link.transport.getDraft(link.abort.signal)
        if (connection !== link) return
        recover(unwrap(draft))
        return
      } catch (recoveryError) {
        if (connection !== link) return
        failure = failureOf(recoveryError)
      }
    }
    if (failure.code === 'offline' && link.unsubscribe) link.waiting = true
    else disconnect()
    onSyncError?.(failure)
  }

  function schedule(link = connection) {
    if (!link || link.running || link.waiting) return
    link.running = true
    void synchronize(link).catch(error => failed(link, error)).finally(() => {
      link.running = false
      if (connection === link && (link.pull || inFlight || snapshot.pending.length > 0)) schedule(link)
    })
  }

  function enqueue(ops: readonly Op[], { label, source = 'user', mode }: DispatchOptions, historyChange?: HistoryChange) {
    if (!ops.length) return
    const txId = newId('tx')
    if (mode === 'exact' && snapshot.pending.length > 0) {
      onRejected?.({ txId, opId: newId('op'), code: 'revision_changed' })
      return
    }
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
    const description = label?.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
    const caption = description && description.length > MAX_DRAFT_LABEL_LENGTH
      ? [...description].slice(0, MAX_DRAFT_LABEL_LENGTH).join('') : description
    const transactionMode = historyChange ? 'compensation' : mode
    const tx: Transaction = { txId, baseRev: snapshot.rev, source, ops: envelopes, ...(caption !== undefined && { label: caption }),
      ...(transactionMode !== undefined && { mode: transactionMode }) }
    if (historyChange) compensation = { ...historyChange, submissionId: txId }
    publish({ ...snapshot, schema: updated, pending: [...snapshot.pending, tx], selection: activeSelection(updated, snapshot.selection) })
    schedule()
  }

  function submitAiProposal(transaction: Transaction, onSettled?: AiProposalSettled): boolean {
    if (!connection || snapshot.pending.length || inFlight || transaction.source !== 'ai' || transaction.mode !== undefined) return false
    const { baseRev, ...body } = transaction
    if (!draftRequestSchema.safeParse({ baseRev, tx: body }).success || !transactionSchema.safeParse(transaction).success) return false
    const tx = structuredClone(transaction)
    inFlight = { tx, waitForReceipt: true, ...(onSettled && { onSettled }) }
    publish({ ...snapshot, pending: [tx] })
    schedule()
    return true
  }

  function canCompensate(direction: HistoryDirection): boolean {
    return snapshot.pending.length === 0 && commands.can(direction)
  }

  function compensate(direction: HistoryDirection): void {
    if (!canCompensate(direction)) return
    const move = commands.prepare(direction, snapshot.schema)
    if (!move) return
    const { txId, label, ops, skipped } = move
    const change = { direction, txId, skipped }
    if (ops.length) {
      const title = direction === 'undo' ? 'Geri al' : 'Yinele'
      enqueue(ops, { label: label ? `${title}: ${label}` : title }, change)
    } else {
      commands.discard(direction)
      publish({ ...snapshot })
      onHistoryConflict?.({ ...change, applied: 0 })
    }
  }

  function select(ids: readonly NodeId[], mode: SelectionMode = 'replace') {
    const selection = changeSelection(snapshot.schema, snapshot.selection, ids, mode)
    if (selection.length === snapshot.selection.length && selection.every((id, index) => id === snapshot.selection[index])) return
    publish({ ...snapshot, selection })
  }

  function paste(payload: ClipboardPayload, target: ParentRef, index: number, options: DispatchOptions = {}) {
    const result = pasteNodes(snapshot.schema, payload, target, index, registry)
    if (result.success) {
      enqueue(result.data, options)
      return result.data
    }
    if (onRejected) {
      const { code, path } = result.error
      onRejected({ txId: newId('tx'), opId: newId('op'), code, ...(path && { path }) })
    }
  }

  function selectInserted(ops: readonly Op[] | undefined) {
    const ids = ops?.flatMap(op => op.kind === 'node.insert' && snapshot.schema.nodes[op.node.id] ? [op.node.id] : [])
    if (ids?.length) select(ids)
  }

  return {
    getSnapshot: () => snapshot,
    dispatch: (ops, options = {}) => enqueue(ops, options),
    submitAiProposal,
    canUndo: () => canCompensate('undo'),
    canRedo: () => canCompensate('redo'),
    undo: () => compensate('undo'),
    redo: () => compensate('redo'),
    copy: () => copyNodes(snapshot.schema, snapshot.selection),
    paste(payload, target, index, options) {
      const ops = paste(payload, target, index, options)
      if (options?.selectInserted) selectInserted(ops)
    },
    duplicate(nodeId, options) {
      const position = nodePosition(snapshot.schema, nodeId)
      if (!position) return
      selectInserted(paste(copyNodes(snapshot.schema, [nodeId]), position.parent, position.index + 1, options))
    },
    select,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    connect(transport) {
      disconnect()
      const link: Connection = { transport, abort: new AbortController(), pull: true, running: false, waiting: false }
      connection = link
      try {
        const unsubscribe = transport.subscribe?.(() => {
          if (connection !== link) return
          link.waiting = false
          link.pull = true
          schedule(link)
        })
        if (unsubscribe) link.unsubscribe = unsubscribe
        schedule(link)
      } catch (error) {
        void failed(link, error)
      }
      return () => {
        if (connection === link) disconnect()
      }
    },
    disconnect,
  }
}
