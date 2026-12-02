import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { hasLocale } from '@wrongform/schema'
import type { FormSchema } from '@wrongform/schema'
import { apply } from './apply.js'
import { listChanges, Positions } from './positions.js'
import type { AppliedOp, NodeRegistry, Op, OpEnvelope, OpError, Transaction } from './types.js'

export interface RevisionedOp extends OpEnvelope {
  readonly rev: number
  readonly txId: string
}

export interface ResyncRequired {
  readonly code: 'resync_required'
  readonly rev: number
}

export interface RejectedOperation {
  readonly code: 'op_rejected'
  readonly txId: string
  readonly opId: string
  readonly error: OpError
}

export interface TransformedTransaction {
  readonly transaction: Transaction
  readonly schema: FormSchema
  readonly skipped: readonly string[]
}

export interface RebasedQueue {
  readonly confirmed: FormSchema
  readonly revision: number
  readonly schema: FormSchema
  readonly pending: readonly Transaction[]
  readonly rejected: readonly RejectedOperation[]
}

interface AppliedStep {
  readonly before: FormSchema
  readonly envelope: OpEnvelope
  readonly result: AppliedOp
}

function missingTarget(schema: FormSchema, op: Op): boolean {
  if ('nodeId' in op && !Object.hasOwn(schema.nodes, op.nodeId)) return true
  if ('pageId' in op && !schema.pages.some(page => page.id === op.pageId)) return true
  return op.kind === 'variable.delete' && !schema.variables.some(variable => variable.name === op.name)
}

function project(step: AppliedStep, target: FormSchema, positions: Positions,
  registry?: NodeRegistry): Result<{ readonly op: Op; readonly schema: FormSchema } | null, OpError> {
  const { op } = step.envelope
  if (op.kind === 'form.locale.add' && hasLocale(target.settings.locales, op.locale)) return Ok(null)
  if (missingTarget(target, op)) {
    return op.kind === 'node.delete' || op.kind === 'page.delete' || op.kind === 'variable.delete' ? Ok(null) : Err({ code: 'target_deleted' })
  }
  if ((op.kind === 'node.set' || op.kind === 'node.unset') && op.path[0] === 'validations') {
    const before = step.before.nodes[op.nodeId]
    const current = target.nodes[op.nodeId]
    if (before?.kind !== 'field' || current?.kind !== 'field' || before.type !== current.type || before.typeVersion !== current.typeVersion
      || JSON.stringify(before.validations ?? []) !== JSON.stringify(current.validations ?? [])) {
      return Err({ code: 'revision_changed', path: ['nodes', op.nodeId, 'validations'] })
    }
  }
  const transformed = positions.project(op, step.before, target)
  const applied = apply(target, transformed, registry)
  if (!applied.success) return applied
  positions.advance(step.before, applied.data.schema, listChanges(step.before, op, step.result.inverse, true),
    listChanges(target, transformed, applied.data.inverse, true))
  return Ok({ op: transformed, schema: applied.data.schema })
}

export function transform(base: FormSchema, op: Op, against: Op, registry?: NodeRegistry): Result<Op | null, OpError> {
  if (op.kind === 'form.restore' || against.kind === 'form.restore') return Err({ code: 'revision_changed' })
  const original = apply(base, op, registry)
  if (!original.success) return original
  const remote = apply(base, against, registry)
  if (!remote.success) return remote
  const positions = new Positions()
  positions.advance(base, remote.data.schema, {}, listChanges(base, against, remote.data.inverse), false)
  const result = project({ before: base, envelope: { opId: 'incoming', op }, result: original.data }, remote.data.schema, positions, registry)
  return result.success ? Ok(result.data?.op ?? null) : result
}

function replay(base: FormSchema, baseRev: number, history: readonly RevisionedOp[], registry: NodeRegistry | undefined) {
  const positions = new Positions()
  let schema = base
  let revision = baseRev
  const observed = new Set<string>()
  for (const { rev, op, txId } of history) {
    if (rev !== revision + 1) return Err<ResyncRequired>({ code: 'resync_required', rev: revision + 1 })
    const applied = apply(schema, op, registry)
    if (!applied.success) return Err<ResyncRequired>({ code: 'resync_required', rev })
    positions.advance(base, applied.data.schema, {}, listChanges(schema, op, applied.data.inverse), false)
    schema = applied.data.schema
    observed.add(txId)
    revision = rev
  }
  return Ok({ schema, revision, positions, observed })
}

function rejected(txId: string, opId: string, error: OpError): RejectedOperation {
  return { code: 'op_rejected', txId, opId, error }
}

function originalSteps(start: FormSchema, tx: Transaction, registry: NodeRegistry | undefined) {
  const steps: AppliedStep[] = []
  let schema = start
  for (const envelope of tx.ops) {
    const applied = apply(schema, envelope.op, registry)
    if (!applied.success) return Err(rejected(tx.txId, envelope.opId, applied.error))
    steps.push({ before: schema, envelope, result: applied.data })
    schema = applied.data.schema
  }
  return Ok({ steps, schema })
}

function leftOnly(positions: Positions, steps: readonly AppliedStep[], target: FormSchema, align: boolean): void {
  for (const { before, result, envelope } of steps) {
    positions.advance(before, target, listChanges(before, envelope.op, result.inverse, true), {}, align)
  }
}

function projectSteps(target: FormSchema, txId: string, steps: readonly AppliedStep[], positions: Positions, registry: NodeRegistry | undefined) {
  const ops: OpEnvelope[] = []
  let schema = target
  for (const step of steps) {
    const projected = project(step, schema, positions, registry)
    if (!projected.success) return Err(rejected(txId, step.envelope.opId, projected.error))
    if (projected.data === null) {
      leftOnly(positions, [step], schema, false)
      continue
    }
    schema = projected.data.schema
    ops.push({ ...step.envelope, op: projected.data.op })
  }
  return Ok({ schema, ops })
}

function rebaseBatch(base: FormSchema, baseRev: number, pending: readonly Transaction[], remote: readonly RevisionedOp[],
  registry: NodeRegistry | undefined, settled: readonly string[]): Result<RebasedQueue, ResyncRequired> {
  const head = replay(base, baseRev, remote, registry)
  if (!head.success) return head
  const { schema: confirmed, revision, observed } = head.data
  const finalized = new Set(settled)
  const restored = remote.some(({ op }) => op.kind === 'form.restore')
  const queue: Transaction[] = []
  const rejectedTxs: RejectedOperation[] = []
  let positions = head.data.positions
  let original = base
  let schema = confirmed
  for (const tx of pending) {
    const local = originalSteps(original, tx, registry)
    if (!local.success) {
      rejectedTxs.push(local.error)
      continue
    }
    original = local.data.schema
    const acknowledged = observed.has(tx.txId)
    if (acknowledged || finalized.has(tx.txId)) {
      leftOnly(positions, local.data.steps, schema, acknowledged)
      continue
    }
    if ((restored || tx.mode === 'compensation') && tx.baseRev !== revision) {
      rejectedTxs.push(rejected(tx.txId, tx.ops[0]!.opId, { code: 'revision_changed' }))
      leftOnly(positions, local.data.steps, schema, false)
      continue
    }
    const trial = positions.fork()
    const rebased = projectSteps(schema, tx.txId, local.data.steps, trial, registry)
    if (!rebased.success) {
      rejectedTxs.push(rebased.error)
      leftOnly(positions, local.data.steps, schema, false)
      continue
    }
    positions = trial
    schema = rebased.data.schema
    if (rebased.data.ops.length) queue.push({ ...tx, baseRev: revision, ops: rebased.data.ops })
  }
  return Ok({ confirmed, revision, schema, pending: queue, rejected: rejectedTxs })
}

export function rebase(base: FormSchema, baseRev: number, pending: readonly Transaction[], remote: readonly RevisionedOp[],
  registry?: NodeRegistry, settled: readonly string[] = []): Result<RebasedQueue, ResyncRequired> {
  // Only the queue head can be in flight. Align its positions at the actual commit revision.
  const headId = pending[0]?.txId
  const acknowledgedAt = remote.findLastIndex(item => item.txId === headId)
  if (acknowledgedAt < 0 || acknowledgedAt === remote.length - 1) return rebaseBatch(base, baseRev, pending, remote, registry, settled)
  const end = acknowledgedAt + 1
  const committed = rebaseBatch(base, baseRev, pending, remote.slice(0, end), registry, [])
  if (!committed.success) return committed
  const { confirmed, revision, pending: remaining, rejected: earlierRejections } = committed.data
  const updated = rebaseBatch(confirmed, revision, remaining, remote.slice(end), registry, settled)
  if (!updated.success) return updated
  return Ok({ ...updated.data, rejected: [...earlierRejections, ...updated.data.rejected] })
}

export function transformTx(base: FormSchema, transaction: Transaction, concurrent: readonly RevisionedOp[],
  registry?: NodeRegistry): Result<TransformedTransaction, ResyncRequired | RejectedOperation> {
  const result = rebase(base, transaction.baseRev, [transaction], concurrent, registry)
  if (!result.success) return result
  const { schema, revision, pending, rejected: failures } = result.data
  if (failures[0]) return Err(failures[0])
  const updated = pending[0] ?? { ...transaction, baseRev: revision, ops: [] }
  const accepted = new Set(updated.ops.map(({ opId }) => opId))
  const skipped = transaction.ops.filter(({ opId }) => !accepted.has(opId)).map(({ opId }) => opId)
  return Ok({ transaction: updated, schema, skipped })
}
