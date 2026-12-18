import { submissionPaymentSchema } from '@wrongform/builder-core/query'
import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import { canReconcileRefundSql } from './refund-store.js'

export const paymentStateSql = `CASE
  WHEN refunded.amount = p.amount_minor THEN 'refunded'
  WHEN refunded.amount > 0 THEN 'partially_refunded'
  WHEN p.mode = 'capture' OR provider.captured THEN 'captured'
  ELSE 'authorized'
END`

export const paymentTotalsSql = `
  CROSS JOIN LATERAL (
    SELECT max(e.amount_minor) FILTER (WHERE e.status = 'refunded') AS refunded,
      bool_or(e.status = 'captured') AS captured
    FROM core.payment_provider_events e
    WHERE e.tenant_id = p.tenant_id AND e.payment_id = p.id AND e.currency = p.currency
  ) provider
  CROSS JOIN LATERAL (
    SELECT least(p.amount_minor, greatest(0, provider.refunded, sum(r.amount_minor))) AS amount
    FROM core.payment_refunds r
    WHERE r.tenant_id = p.tenant_id AND r.payment_id = p.id AND r.currency = p.currency AND r.status = 'succeeded'
  ) refunded`

export async function formHasPayments(tx: SqlExecutor, tenantId: string, formId: string) {
  const [record] = await tx.query(`SELECT EXISTS (
    SELECT 1 FROM core.payment_intents WHERE tenant_id = $1 AND form_id = $2 AND consumed_by IS NOT NULL
  ) AS present`, [tenantId, formId])
  return v.object({ present: v.boolean() }).parse(record).present
}

export async function readPaymentSnapshot(tx: SqlExecutor, tenantId: string, formId: string, submissionId: string) {
  const [record] = await tx.query(`
    SELECT p.amount_minor::float8 AS "amountMinor", p.currency, refunded.amount::float8 AS "refundedMinor",
      ${paymentStateSql} AS status,
      coalesce(history.refunds, '[]'::jsonb) AS refunds
    FROM core.payment_intents p
    ${paymentTotalsSql}
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object(
        'refundId', id, 'amountMinor', amount_minor, 'status', status,
        'createdAt', to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) || CASE WHEN can_reconcile THEN '{"canCheck":true}'::jsonb ELSE '{}'::jsonb END
      ORDER BY unresolved DESC, created_at DESC, id DESC) AS refunds
      FROM (
        SELECT id, amount_minor, status, created_at, status IN ('reserved', 'pending') AS unresolved,
          (${canReconcileRefundSql}) AS can_reconcile
        FROM core.payment_refunds
        WHERE tenant_id = p.tenant_id AND payment_id = p.id AND currency = p.currency
        ORDER BY unresolved DESC, created_at DESC, id DESC LIMIT 20
      ) recent
    ) history
    WHERE p.tenant_id = $1 AND p.form_id = $2 AND p.consumed_by = $3
  `, [tenantId, formId, submissionId])
  return record ? submissionPaymentSchema.parse(record) : undefined
}
