import { analyzeForm } from '@wrongform/engine'
import type { AnalysisIssue, EngineRegistry } from '@wrongform/engine'
import { newId } from '@wrongform/schema'
import type { FormSchema, FormSchemaDiff, NodeId } from '@wrongform/schema'
import { diff } from '../diff.js'
import { apply } from '../ops/apply.js'
import type { NodeRegistry, Op, OpEnvelope, OpError, Transaction } from '../ops/types.js'

type GhostChange = FormSchemaDiff['nodes'][number]['kind']

export type AiReviewIssue =
  | { readonly kind: 'operation'; readonly opId: string; readonly error: OpError }
  | { readonly kind: 'schema'; readonly issue: AnalysisIssue }

export interface AiProposalReview {
  readonly preview: FormSchema
  readonly ops: readonly OpEnvelope[]
  readonly changes: FormSchemaDiff
  readonly issues: readonly AiReviewIssue[]
  readonly originalGhosts: ReadonlyMap<NodeId, GhostChange>
  readonly proposedGhosts: ReadonlyMap<NodeId, GhostChange>
  readonly canApply: boolean
}

export function reviewAiProposal(original: FormSchema, transaction: Transaction, selected: ReadonlySet<string>,
  registry: NodeRegistry | undefined, engineRegistry: EngineRegistry): AiProposalReview {
  const ops = transaction.ops.filter(({ opId }) => selected.has(opId))
  const issues: AiReviewIssue[] = []
  let preview = original
  for (const { opId, op } of ops) {
    const result = apply(preview, op, registry)
    if (result.success) preview = result.data.schema
    else issues.push({ kind: 'operation', opId, error: result.error })
  }
  const changes = preview === original ? { nodes: [], pages: [], settings: [] } : diff(original, preview)
  const changed = Boolean(changes.nodes.length || changes.pages.length || changes.settings.length)
  if (changed && !issues.length) {
    const analysis = analyzeForm(preview, engineRegistry)
    const diagnostics = analysis.success ? analysis.data.diagnostics : analysis.error
    for (const issue of diagnostics) {
      if (issue.severity === 'error') issues.push({ kind: 'schema', issue })
    }
  }
  return {
    preview, ops, changes, issues, canApply: changed && issues.length === 0,
    originalGhosts: new Map(changes.nodes.filter(change => change.kind !== 'added').map(({ id, kind }) => [id, kind])),
    proposedGhosts: new Map(changes.nodes.filter(change => change.kind !== 'removed').map(({ id, kind }) => [id, kind])),
  }
}

export function createReviewedAiTransaction(proposal: Transaction, ops: readonly OpEnvelope[]): Transaction {
  return {
    txId: newId('tx'), baseRev: proposal.baseRev, source: 'ai', ops: [...ops],
    ...(proposal.label !== undefined && { label: proposal.label }),
  }
}

export function createAiOperationsTransaction(revision: number, operations: readonly Op[], label: string): Transaction {
  return { txId: newId('tx'), baseRev: revision, source: 'ai', label, ops: operations.map(op => ({ opId: newId('op'), op })) }
}
