import { v } from '@oxog/vld'
import { apply, opSchema } from '@wrongform/builder-core'
import type { NodeRegistry, Op, RevisionedOp } from '@wrongform/builder-core'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { draftEnvelopeSchema, revisionSchema } from '../../api/schemas/drafts.js'
import { requireFormPermission } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'

type DraftSchema = ReturnType<typeof baseSchema>
const storedDraft = v.strictObject({ workspaceId: v.string(), title: v.string(), rev: v.string(), schema: v.unknown() })
const storedOp = draftEnvelopeSchema.extend({ rev: v.string(), txId: v.string(), inverse: v.array(opSchema) })
type HistoryItem = RevisionedOp & { readonly inverse: readonly Op[] }
export const draftHistoryLimit = 1_000

function baseSchema(value: unknown) {
  const parsed = migrateSchema(value)
  if (!parsed.success) throw new WfError('db.invalid_draft', 'Invalid stored draft schema')
  return parsed.data
}

export async function loadDraft(tx: SqlExecutor, scope: FormScope, formId: string, write = false,
  permission: 'forms:edit' | 'forms:read' = write ? 'forms:edit' : 'forms:read') {
  const [record] = await tx.query(`
    SELECT f.workspace_id AS "workspaceId", f.title, f.draft_rev::text AS rev, f.draft_schema AS schema
    FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL
    ${write ? 'FOR UPDATE OF f' : ''}
  `, [scope.tenantId, formId])
  if (!record) throw new WfError('forms.not_found', 'The form was not found')
  const row = storedDraft.parse(record)
  requireFormPermission(scope, permission, row.workspaceId)
  return { schema: baseSchema(row.schema), rev: revisionSchema.parse(Number(row.rev)), workspaceId: row.workspaceId, title: row.title }
}

export function resync(): never {
  throw new WfError('conflict.resync_required', 'Fetch the current draft before continuing')
}

export async function readDraftHistory(tx: SqlExecutor, tenantId: string, formId: string, baseRev: number, head: number): Promise<HistoryItem[]> {
  if (baseRev > head || head - baseRev > draftHistoryLimit) return resync()
  if (baseRev === head) return []
  const rows = await tx.query(`
    SELECT rev::text AS rev, tx_id AS "txId", op_id AS "opId", payload AS op, inverse
    FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 AND rev >= $3 AND rev <= $4 ORDER BY form_ops.rev
  `, [tenantId, formId, baseRev, head])
  const items: HistoryItem[] = []
  let baseTransaction: string | undefined
  for (const raw of rows) {
    const parsed = storedOp.safeParse(raw)
    if (!parsed.success) return resync()
    const rev = Number(parsed.data.rev)
    if (rev === baseRev) {
      baseTransaction = parsed.data.txId
      continue
    }
    if (rev !== baseRev + items.length + 1) return resync()
    items.push({ ...parsed.data, rev })
  }
  if (items.length !== head - baseRev || items[0]?.txId === baseTransaction) return resync()
  return items
}

export function publicHistory(items: readonly HistoryItem[]): RevisionedOp[] {
  return items.map(({ rev, txId, opId, op }) => ({ rev, txId, opId, op }))
}

export function restoreBase(current: DraftSchema, history: readonly HistoryItem[], registry: NodeRegistry): DraftSchema {
  let schema = current
  for (const row of history.toReversed()) {
    for (const op of row.inverse) {
      const restored = apply(schema, op, registry)
      if (!restored.success) return resync()
      schema = restored.data.schema
    }
  }
  return schema
}
