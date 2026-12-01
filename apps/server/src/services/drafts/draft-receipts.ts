import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { draftReceiptSchema } from '../../api/schemas/drafts.js'
import type { DraftReceipt, DraftRequest } from '../../api/schemas/drafts.js'
import type { FormScope } from '../forms/form-access.js'

const receiptRow = v.strictObject({
  tx_id: v.string(), actor_kind: v.string(), actor_id: v.string(), request_hash: v.string(),
  idempotency_key_hash: v.string().nullable(), response: draftReceiptSchema,
})
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export function draftReceiptIdentity(request: DraftRequest, key: string | null) {
  const canonical = JSON.stringify(request, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
  })
  return { txId: request.tx.txId, digest: hash(canonical), keyHash: key === null ? null : hash(key) }
}

type Identity = ReturnType<typeof draftReceiptIdentity>

export async function replayDraftReceipt(tx: SqlExecutor, scope: FormScope, formId: string, identity: Identity): Promise<DraftReceipt | null> {
  const rows = await tx.query(`
    SELECT tx_id, actor_kind, actor_id, request_hash, idempotency_key_hash, response
    FROM core.form_transactions WHERE tenant_id = $1 AND form_id = $2
      AND (tx_id = $3 OR (actor_kind = $4 AND actor_id = $5 AND idempotency_key_hash = $6))
  `, [scope.tenantId, formId, identity.txId, scope.actor.kind, scope.actor.id, identity.keyHash])
  if (!rows.length) return null
  const previous = receiptRow.parse(rows[0])
  if (rows.length !== 1 || previous.tx_id !== identity.txId || previous.actor_kind !== scope.actor.kind
      || previous.actor_id !== scope.actor.id || previous.request_hash !== identity.digest
      || (identity.keyHash !== null && previous.idempotency_key_hash !== identity.keyHash)) {
    throw new WfError('conflict.form_transaction', 'The transaction ID or idempotency key is already in use')
  }
  return previous.response
}

export async function writeDraftReceipt(tx: SqlExecutor, scope: FormScope, formId: string, identity: Identity, response: DraftReceipt) {
  await tx.query(`
    INSERT INTO core.form_transactions (tenant_id, form_id, tx_id, actor_kind, actor_id, request_hash, idempotency_key_hash, response)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
  `, [scope.tenantId, formId, identity.txId, scope.actor.kind, scope.actor.id, identity.digest, identity.keyHash, response])
}
