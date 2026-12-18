import { randomUUID } from 'node:crypto'
import { v } from '@oxog/vld'
import { paymentRefundReceiptSchema as refundReceipt } from '@wrongform/builder-core/query'
import { newId, paymentQuoteAmountSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const refundKeySchema = v.string().min(16).max(128).regex(/^[!-~]+$/u)
const amount = paymentQuoteAmountSchema.shape.amountMinor
export { refundReceipt }
export const providerRefund = refundReceipt.extend({ refundId: v.string().min(1).max(256) })
const storedRefund = refundReceipt.omit({ status: true }).extend({
  status: v.enum(['reserved', 'pending', 'succeeded', 'failed']),
  requestedMinor: amount.nullable(), providerRefundId: v.string().nullable(), claimToken: v.string().nullable(), canReconcile: v.boolean(),
})
type StoredRefund = v.infer<typeof storedRefund>
export interface RefundBalance {
  capturedMinor: v.infer<typeof amount>
  refundedMinor: number
  currency: v.infer<typeof refundReceipt.shape.currency>
}

export const canReconcileRefundSql = "status = 'reserved' AND NOT create_is_idempotent"
const columns = `id AS "refundId", amount_minor::float8 AS "amountMinor", currency, status, requested_minor::float8 AS "requestedMinor",
  provider_refund_id AS "providerRefundId", claim_token AS "claimToken", (${canReconcileRefundSql}) AS "canReconcile"`
const scopeFilter = 'tenant_id = $1 AND payment_id = $2 AND request_key_hash = $3'
const idFilter = 'tenant_id = $1 AND payment_id = $2 AND id = $3'

type PaymentScope = readonly [tenantId: string, paymentId: string]
export type RefundScope = readonly [tenantId: string, paymentId: string, requestKeyHash: string]

export async function readRefundById(tx: SqlExecutor, scope: PaymentScope, id: string): Promise<StoredRefund | null> {
  const [row] = await tx.query(`SELECT ${columns} FROM core.payment_refunds WHERE ${idFilter}`, [...scope, id])
  return row ? storedRefund.parse(row) : null
}

export async function readRefund(tx: SqlExecutor, scope: RefundScope, requested: number | null): Promise<StoredRefund | null> {
  const [row] = await tx.query(`SELECT ${columns} FROM core.payment_refunds WHERE ${scopeFilter}`, scope)
  if (!row) return null
  const refund = storedRefund.parse(row)
  if (refund.requestedMinor !== requested) throw new WfError('conflict.idempotency_key', 'This refund key was used for a different amount')
  return refund
}

export async function reserveRefund(tx: SqlExecutor, scope: RefundScope, requested: number | null, snapshot: RefundBalance | undefined,
  createIsIdempotent: boolean) {
  const current = await readRefund(tx, scope, requested)
  if (current?.status === 'reserved') {
    const [claimed] = await tx.query(`
      UPDATE core.payment_refunds SET claim_token = $4,
        claim_until = LEAST(statement_timestamp() + interval '60 seconds', created_at + interval '15 minutes')
      WHERE ${scopeFilter} AND status = 'reserved' AND claim_until <= statement_timestamp()
        AND create_is_idempotent AND $5 AND created_at > statement_timestamp() - interval '15 minutes'
      RETURNING ${columns}`, [...scope, randomUUID(), createIsIdempotent])
    if (!claimed) throw new WfError('conflict.refund_pending', 'The existing refund is in progress or requires reconciliation')
    return storedRefund.parse(claimed)
  }
  if (current) return current
  if (!snapshot) throw new WfError('conflict.refund_unavailable', 'The refundable amount is unavailable')

  const [row] = await tx.query(`
    SELECT coalesce(sum(amount_minor) FILTER (WHERE status = 'succeeded'), 0)::float8 AS refunded,
      count(*) FILTER (WHERE status IN ('reserved', 'pending')) > 0 AS pending
    FROM core.payment_refunds WHERE tenant_id = $1 AND payment_id = $2`, scope.slice(0, 2))
  const local = v.strictObject({ refunded: v.number().int().nonnegative(), pending: v.boolean() }).parse(row)
  if (local.pending) throw new WfError('conflict.refund_pending', 'Another refund is awaiting confirmation')
  const remaining = snapshot.capturedMinor - Math.max(snapshot.refundedMinor, local.refunded)
  const units = requested ?? remaining
  if (units <= 0 || units > remaining) throw new WfError('conflict.refund_amount', 'The refund exceeds the remaining captured amount')
  const [saved] = await tx.query(`
    INSERT INTO core.payment_refunds (tenant_id, payment_id, request_key_hash, id, requested_minor, amount_minor, currency, status, claim_token, claim_until, create_is_idempotent)
    VALUES ($1, $2, $3, $4, $5, $6, $7, 'reserved', $8, statement_timestamp() + interval '60 seconds', $9)
    RETURNING ${columns}`, [...scope, newId('prf'), requested, units, snapshot.currency, randomUUID(), createIsIdempotent])
  return storedRefund.parse(saved)
}

export async function completeRefund(tx: SqlExecutor, scope: PaymentScope, reserved: StoredRefund, result: v.infer<typeof providerRefund>) {
  if (result.amountMinor !== reserved.amountMinor || result.currency !== reserved.currency ||
      (reserved.providerRefundId !== null && result.refundId !== reserved.providerRefundId)) {
    throw new WfError('plugin.unavailable', 'The provider refund did not match the recorded request')
  }
  const [saved] = await tx.query(`
    UPDATE core.payment_refunds SET status = $4, provider_refund_id = $5, claim_token = NULL, claim_until = NULL
    WHERE ${idFilter} AND (
      (status = 'reserved' AND claim_token = $6) OR (status = 'pending' AND provider_refund_id = $5)
    )
    RETURNING ${columns}`, [...scope, reserved.refundId, result.status, result.refundId, reserved.claimToken])
  const latest = saved ? storedRefund.parse(saved) : await readRefundById(tx, scope, reserved.refundId)
  if (!latest || latest.status === 'reserved') throw new WfError('conflict.refund_pending', 'The refund request is still in progress')
  return toRefundReceipt(latest)
}

export function toRefundReceipt({ refundId, amountMinor, currency, status }: StoredRefund) {
  return refundReceipt.parse({ refundId, amountMinor, currency, status })
}
