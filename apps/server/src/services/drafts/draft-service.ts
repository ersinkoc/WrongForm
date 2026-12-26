import { isDeepStrictEqual } from 'node:util'
import { v } from '@oxog/vld'
import { apply, formRestoreResultSchema, planFormRestore, transactionSchema, transformTx } from '@wrongform/builder-core'
import type { FormRestoreInput, FormSchema, NodeRegistry, Op, OpEnvelope, RevisionedOp, Transaction } from '@wrongform/builder-core'
import { migrateSchema, newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { draftEnvelopeSchema, draftRequestSchema, revisionSchema } from '../../api/schemas/drafts.js'
import type { DraftReceipt, DraftRequest } from '../../api/schemas/drafts.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { replayCreation } from '../tenancy/creation-requests.js'
import { checkDraftSchema } from '../builder-catalog/draft-check.js'
import { activeDraftFunctions, activeDraftValidators, referencedDraftValidators } from '../scripts/draft-functions.js'
import { loadDraft, publicHistory, readDraftHistory, restoreBase, resync } from './draft-history.js'
import { draftReceiptIdentity, replayDraftReceipt, writeDraftReceipt } from './draft-receipts.js'
import { draftNodeRegistry } from './draft-registry.js'

type DraftKernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'registries' | 'enabledTenantPlugins'>
type Draft = Awaited<ReturnType<typeof loadDraft>>
type CommitRow = RevisionedOp & { readonly inverse: readonly Op[] }
const publishedSnapshot = v.strictObject({ version: v.number().int().positive(), schema: v.unknown() })

function validateTransaction(request: DraftRequest) {
  const { baseRev, tx: body } = request
  const validated = transactionSchema.safeParse({ ...body, baseRev })
  if (!validated.success) throw new WfError('validation.failed', 'The transaction failed validation', { issues: validated.error.issues })
  if (validated.data.ops.some(({ op }) => op.kind === 'form.restore')) {
    throw new WfError('validation.form_restore_route', 'The version restore route is required for this operation')
  }
  return validated.data
}

async function validateMcpChanges(tx: SqlExecutor, tenantId: string, before: FormSchema, after: FormSchema,
  registries: DraftKernel['registries'], enabled: ReadonlySet<string>) {
  if (isDeepStrictEqual(before, after)) throw new WfError('validation.mcp_no_changes', 'The proposal does not change the draft')
  for (const node of Object.values(before.nodes)) {
    if (node.kind !== 'field' || !node.sensitive) continue
    const updated = after.nodes[node.id]
    if (updated && (updated.kind !== 'field' || !updated.sensitive)) {
      throw new WfError('validation.mcp_sensitive_node', 'A sensitive field must remain protected')
    }
  }
  const functions = await activeDraftFunctions(tx, tenantId)
  const needValidators = referencedDraftValidators(after).size > 0 || referencedDraftValidators(before).size > 0
  const validators = needValidators ? await activeDraftValidators(tx, tenantId) : undefined
  const errors = checkDraftSchema(after, registries, enabled, functions, validators).filter(issue => issue.severity === 'error')
  if (!errors.length) return
  const identity = ({ code, path }: (typeof errors)[number]) => JSON.stringify([code, path])
  const existing = new Set(checkDraftSchema(before, registries, enabled, functions, validators)
    .filter(issue => issue.severity === 'error').map(identity))
  if (errors.some(issue => !existing.has(identity(issue)))) {
    throw new WfError('validation.mcp_draft_invalid', 'The proposal introduces a form validation error')
  }
}

function prepareCommit(initial: Draft, txId: string, ops: readonly OpEnvelope[], registry: NodeRegistry) {
  const rows: CommitRow[] = []
  let { schema, rev } = initial
  for (const envelope of ops) {
    const applied = apply(schema, envelope.op, registry)
    if (!applied.success) throw new WfError('hook.invalid_result', 'A hook produced an invalid form operation')
    rev = revisionSchema.parse(rev + 1)
    rows.push({ ...envelope, txId, rev, inverse: applied.data.inverse })
    schema = applied.data.schema
  }
  return { schema, rev, rows }
}

async function writeCommit(sql: SqlExecutor, scope: FormScope, formId: string, input: Transaction, commit: ReturnType<typeof prepareCommit>) {
  if (!commit.rows.length) return
  const rows = commit.rows.map(({ rev, opId, op, inverse }) => ({ rev, op_id: opId, kind: op.kind, payload: op, inverse }))
  const inserted = await sql.query(`
    INSERT INTO core.form_ops (form_id, tenant_id, tx_id, source, actor_id, rev, op_id, kind, payload, inverse)
    SELECT $2, $1, $3, $4, $5, item.rev, item.op_id, item.kind, item.payload, item.inverse
    FROM pg_catalog.jsonb_to_recordset($6::text::jsonb) AS item(rev bigint, op_id text, kind text, payload jsonb, inverse jsonb)
    WHERE NOT EXISTS (
      SELECT 1 FROM core.form_pruned_op_ids WHERE tenant_id = $1 AND form_id = $2 AND op_id = item.op_id
    )
    ON CONFLICT (tenant_id, form_id, op_id) DO NOTHING RETURNING op_id
  `, [scope.tenantId, formId, input.txId, input.source, scope.actor.id, JSON.stringify(rows)])
  if (inserted.length !== rows.length) throw new WfError('conflict.form_operation', 'An operation ID is already in use')
  await sql.query(`
    UPDATE core.forms SET draft_rev = $3, draft_schema = $4::jsonb, updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2
  `, [scope.tenantId, formId, commit.rev, commit.schema])
  await sql.query("SELECT pg_catalog.pg_notify('wf_form', $1)", [`${formId}:${commit.rev}`])
}

async function beforeApply(kernel: DraftKernel, scope: FormScope, formId: string, draft: Draft,
  envelopes: readonly OpEnvelope[], enabled: ReadonlySet<string>): Promise<OpEnvelope[]> {
  if (envelopes.length === 0) return []
  const { ops } = await kernel.hooks.run('form.ops.beforeApply', {
    form: { id: formId, workspaceId: draft.workspaceId, draftRev: draft.rev, schema: draft.schema },
    ops: envelopes,
    actor: scope.actor,
  }, { tenantId: scope.tenantId, requestId: scope.requestId }, enabled)
  if (!Array.isArray(ops) || ops.length !== envelopes.length) throw new WfError('hook.invalid_result', 'A hook changed the operation group')
  return ops.map((item, index) => {
    const parsed = draftEnvelopeSchema.safeParse(item)
    if (!parsed.success || parsed.data.opId !== envelopes[index]?.opId) {
      throw new WfError('hook.invalid_result', 'A hook changed an operation identity or returned an invalid operation')
    }
    return parsed.data
  })
}

export async function initializeAiDraft(kernel: DraftKernel, tx: SqlExecutor, scope: FormScope, formId: string,
  draft: Draft, input: Transaction, authority = tx): Promise<void> {
  if (input.ops.some(({ op }) => op.kind === 'form.restore')) {
    throw new WfError('validation.form_restore_route', 'The version restore route is required for this operation')
  }
  const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
  const registry = draftNodeRegistry(kernel.registries, enabled)
  let commit: ReturnType<typeof prepareCommit>
  try {
    commit = prepareCommit(draft, input.txId, input.ops, registry)
  } catch (error) {
    if (!(error instanceof WfError) || error.code !== 'hook.invalid_result') throw error
    throw new WfError('validation.failed', 'The AI proposal cannot be applied to the initial form')
  }
  const issues = checkDraftSchema(commit.schema, kernel.registries, enabled).filter(issue => issue.severity === 'error')
  if (issues.length) throw new WfError('validation.failed', 'The AI proposal is no longer valid', { issues })
  const approved = await beforeApply(kernel, scope, formId, draft, structuredClone(input.ops), enabled)
  if (!isDeepStrictEqual(approved, input.ops)) throw new WfError('conflict.ai_proposal_changed', 'Generate a new proposal after the hook changed it')
  await writeCommit(tx, scope, formId, input, commit)
  const { baseRev, ...body } = input
  const identity = draftReceiptIdentity(draftRequestSchema.parse({ baseRev, tx: body }), null)
  await writeDraftReceipt(tx, scope, formId, identity, { rev: commit.rev, applied: publicHistory(commit.rows), transformed: [], rejected: [] })
}

export function createDraftService(kernel: DraftKernel, router?: Pick<TenantContentRouter, 'read'> & Partial<Pick<TenantContentRouter, 'write'>>) {
  const withScope = withFormScope(kernel, router)
  const read = withFormReadScope(kernel, router)
  return {
    previewMcpTransaction(formId: string, request: DraftRequest) {
      const input = validateTransaction(request)
      return read(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId, false, 'forms:edit')
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:edit', draft.workspaceId)
        if (draft.rev !== input.baseRev) throw new WfError('conflict.stale', 'The form draft has changed')
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const registry = draftNodeRegistry(kernel.registries, enabled)
        const projected = transformTx(draft.schema, input, [], registry)
        if (!projected.success) throw new WfError('validation.mcp_draft_invalid', 'An operation in the proposal is invalid')
        const ops = projected.data.transaction.ops
        if (!isDeepStrictEqual(ops, input.ops)) throw new WfError('conflict.mcp_proposal_changed', 'Validation changed the proposal')
        const { schema } = prepareCommit(draft, input.txId, ops, registry)
        await validateMcpChanges(tx, scope.tenantId, draft.schema, schema, kernel.registries, enabled)
        return { before: draft.schema, after: schema }
      })
    },
    getDraft(formId: string) {
      return read(async (tx, scope, authority) => {
        const { schema, rev, workspaceId } = await loadDraft(tx, scope, formId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        return { schema, rev }
      })
    },
    getOps(formId: string, sinceRev: number) {
      return read(async (tx, scope, authority) => {
        const { rev, workspaceId } = await loadDraft(tx, scope, formId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        const history = await readDraftHistory(tx, scope.tenantId, formId, sinceRev, rev)
        return { rev, items: publicHistory(history) }
      })
    },
    restoreVersion(formId: string, input: FormRestoreInput, idempotencyKey: string | null) {
      return withScope(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId, true)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:edit', draft.workspaceId)
        requireFormPermission(scope, 'forms:read', draft.workspaceId)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.restore' }, idempotencyKey,
          [formId, input.versionId, input.expectedDraftRev], formRestoreResultSchema, async () => {
            if (draft.rev !== input.expectedDraftRev) throw new WfError('conflict.stale', 'The form draft has changed')
            const [row] = await tx.query(`SELECT version, schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3`,
              [scope.tenantId, formId, input.versionId])
            if (!row) throw new WfError('form_versions.not_found', 'The published version was not found')
            const version = publishedSnapshot.parse(row)
            const migrated = migrateSchema(version.schema)
            if (!migrated.success) throw new WfError('db.invalid_form_schema', 'The published form schema is invalid')
            const op = planFormRestore(draft.schema, migrated.data)
            if (!op) return { rev: draft.rev, restored: false }
            const transaction: Transaction = { txId: newId('tx'), baseRev: draft.rev, source: 'system', mode: 'compensation',
              label: `Restored version ${version.version}`, ops: [{ opId: newId('op'), op }] }
            const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
            const registry = draftNodeRegistry(kernel.registries, enabled)
            const approved = await beforeApply(kernel, scope, formId, draft, structuredClone(transaction.ops), enabled)
            if (!isDeepStrictEqual(approved, transaction.ops)) throw new WfError('hook.invalid_result', 'A hook changed the version restore')
            const commit = prepareCommit(draft, transaction.txId, approved, registry)
            await writeCommit(tx, scope, formId, transaction, commit)
            await tx.emit('form.version_restored', { versionId: input.versionId, draftRev: commit.rev }, { subject: { type: 'form', id: formId } })
            return { rev: commit.rev, restored: true }
          })
      })
    },
    submitTransaction(formId: string, request: DraftRequest, idempotencyKey: string | null = null,
      validateReviewedMcp = false): Promise<DraftReceipt> {
      const input = validateTransaction(request)
      const { baseRev } = input
      const identity = draftReceiptIdentity(request, idempotencyKey)
      return withScope(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId, true)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:edit', draft.workspaceId)
        const previous = await replayDraftReceipt(tx, scope, formId, identity)
        if (previous) return previous
        async function reject(rejection: DraftReceipt['rejected'][number]): Promise<DraftReceipt> {
          const receipt = { rev: draft.rev, applied: [], transformed: [], rejected: [rejection] }
          await writeDraftReceipt(tx, scope, formId, identity, receipt)
          return receipt
        }
        const history = await readDraftHistory(tx, scope.tenantId, formId, baseRev, draft.rev)
        if (history.some(item => item.txId === input.txId)) return resync()
        const exactRevision = input.mode !== undefined
        if (exactRevision && baseRev !== draft.rev) {
          return reject({ opId: input.ops[0]!.opId, code: 'revision_changed' })
        }
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        const registry = draftNodeRegistry(kernel.registries, enabled)
        const base = restoreBase(draft.schema, history, registry)
        const projected = transformTx(base, input, publicHistory(history), registry)
        if (!projected.success) {
          if (projected.error.code === 'resync_required') return resync()
          const { opId, error } = projected.error
          return reject({ opId, code: error.code, ...(error.path && { path: [...error.path] }) })
        }
        const ops = projected.data.transaction.ops
        const envelopes = await beforeApply(kernel, scope, formId, draft, exactRevision ? structuredClone(ops) : ops, enabled)
        const originals = new Map(input.ops.map(({ opId, op }) => [opId, op]))
        const transformed = envelopes.filter(({ opId, op }) => !isDeepStrictEqual(originals.get(opId), op)).map(({ opId }) => opId)
        if (exactRevision && transformed[0]) return reject({ opId: transformed[0], code: input.mode === 'compensation' ? 'compensation_modified' : 'transaction_modified' })
        const commit = prepareCommit(draft, input.txId, envelopes, registry)
        if (validateReviewedMcp) await validateMcpChanges(tx, scope.tenantId, draft.schema, commit.schema, kernel.registries, enabled)
        await writeCommit(tx, scope, formId, input, commit)
        const receipt = { rev: commit.rev, applied: publicHistory(commit.rows), transformed, rejected: [] }
        await writeDraftReceipt(tx, scope, formId, identity, receipt)
        return receipt
      })
    },
  }
}
