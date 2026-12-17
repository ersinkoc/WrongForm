import { v } from '@oxog/vld'
import { appendAudit, can, paymentQuoteAmountSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { runPublishedContribution } from '../respondent/published-contributions.js'
import { paymentProviderBinding } from './provider-account.js'
import { completeRefund, providerRefund, readRefund, refundKeySchema, refundReceipt, reserveRefund, toRefundReceipt } from './refund-store.js'
import type { RefundBalance, RefundScope } from './refund-store.js'

const payment = paymentQuoteAmountSchema.extend({
  id: v.string(), provider: v.string(), providerIntentId: v.string(), binding: v.string(), workspaceId: v.string(),
})
const balance = paymentQuoteAmountSchema.extend({ refundedMinor: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) })
const input = v.strictObject({ amountMinor: paymentQuoteAmountSchema.shape.amountMinor.nullable() })

async function loadRefundPayment(tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, submissionId: string, lock = false) {
  if (scope.actor.kind !== 'user' || !can(scope.permissions, 'tenant:manage')) {
    throw new WfError('auth.forbidden', 'Refunds require an organization manager')
  }
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [row] = await tx.query(`
    SELECT p.id, p.provider, p.provider_intent_id AS "providerIntentId", p.provider_binding AS binding,
      p.amount_minor::float8 AS "amountMinor", p.currency, f.workspace_id AS "workspaceId"
    FROM core.payment_intents p
    JOIN core.submissions s ON s.tenant_id = p.tenant_id AND s.id = p.consumed_by AND s.form_id = p.form_id AND s.deleted_at IS NULL
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE p.tenant_id = $1 AND p.consumed_by = $2 AND p.provider_intent_id IS NOT NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
    ${lock ? 'FOR UPDATE OF p' : ''}
  `, [scope.tenantId, submissionId, workspaces])
  if (!row) throw new WfError('payment.not_found', 'The response has no accessible payment')
  const result = payment.parse(row)
  if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', result.workspaceId)
  return result
}

function providerUnavailable(): never {
  throw new WfError('plugin.unavailable', 'The payment provider could not complete the refund request')
}

export function createPaymentRefundRoute(kernel: Pick<WrongformKernel, 'events' | 'isCurrentPlugin' | 'registries' | 'requests'> & {
  readonly configurations: Pick<WrongformKernel['configurations'], 'forTenant'>
},
  content?: Pick<TenantContentRouter, 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/payment/refunds', method: 'post', operationId: 'refundSubmissionPayment',
    summary: 'Request or check a refund for a captured response payment', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema },
      { in: 'header', name: 'Idempotency-Key', required: true, schema: refundKeySchema }],
    body: input, maxBodyBytes: 1024,
    responses: {
      200: { description: 'Recorded refund state', schema: refundReceipt }, 403: { description: 'Refund authority is required' },
      404: { description: 'No accessible payment for the response' }, 409: { description: 'Refund conflicts with the current payment state' },
      503: { description: 'The payment provider or refund storage is unavailable' },
    },
  }, async ({ request, params }, { amountMinor: requested }) => {
    const submissionId = submissionIdSchema.parse(params.id)
    const requestKey = refundKeySchema.parse(request.headers.get('idempotency-key'))
    const requestHash = canonicalJsonHash([requestKey])
    const reply = (receipt: v.infer<typeof refundReceipt>) => jsonResponse(receipt, 200, { 'Cache-Control': 'no-store' })
    const initial = await withScope(async (tx, scope, authority) => {
      const current = await loadRefundPayment(tx, scope, authority, submissionId)
      const refundScope: RefundScope = [scope.tenantId, current.id, requestHash]
      const previous = await readRefund(tx, refundScope, requested)
      if (previous?.status === 'failed' || previous?.status === 'succeeded') return { receipt: toRefundReceipt(previous) }
      const provider = kernel.registries.paymentProviders.get(current.provider)
      if (!provider) return providerUnavailable()
      const selected = (await effectivePluginInstallations(authority, scope.tenantId)).get(provider.pluginId)
      if (!selected || !kernel.isCurrentPlugin?.(provider.pluginId, selected.candidate)) return providerUnavailable()
      return { current, previous, scope, refundScope, provider, selected }
    })
    if ('receipt' in initial) return reply(initial.receipt)
    const { current, scope, refundScope, provider, selected, previous } = initial

    async function run<Result>(call: (signal: AbortSignal) => Promise<Result>) {
      return runPublishedContribution(request.signal, 10_000, call).catch(providerUnavailable)
    }
    const account = await run(async signal => provider.checkoutAccount(
      provider.configSchema.parse(await kernel.configurations.forTenant(provider.pluginId, scope.tenantId)), signal))
    const refunds = account.refunds
    if (!refunds || paymentProviderBinding(scope.tenantId, current.provider, selected.version, account.binding) !== current.binding) {
      return providerUnavailable()
    }
    let snapshot: RefundBalance | undefined
    if (!previous) {
      const funds = await run(signal => refunds.refundable(current.providerIntentId, signal))
      const parsed = funds && balance.safeParse({ amountMinor: funds.capturedMinor, refundedMinor: funds.refundedMinor, currency: funds.currency })
      if (!parsed || !parsed.success || parsed.data.amountMinor !== current.amountMinor || parsed.data.currency !== current.currency) {
        throw new WfError('conflict.refund_amount', 'The provider could not verify captured funds for this payment')
      }
      snapshot = { capturedMinor: parsed.data.amountMinor, refundedMinor: parsed.data.refundedMinor, currency: parsed.data.currency }
    }
    const reserved = await withScope(async (tx, fresh, authority) => {
      const locked = await loadRefundPayment(tx, fresh, authority, submissionId, true)
      if (locked.id !== current.id || locked.binding !== current.binding || locked.providerIntentId !== current.providerIntentId) {
        throw new WfError('conflict.refund_stale', 'The payment changed while authorizing the refund')
      }
      const enabled = (await effectivePluginInstallations(authority, fresh.tenantId)).get(provider.pluginId)
      if (!enabled || enabled.version !== selected.version || enabled.candidate !== selected.candidate ||
          kernel.registries.paymentProviders.get(provider.fullName) !== provider || !kernel.isCurrentPlugin?.(provider.pluginId, enabled.candidate)) {
        return providerUnavailable()
      }
      const reserved = await reserveRefund(tx, refundScope, requested, snapshot)
      if (reserved.status === 'reserved') await appendAudit(authority, {
        tenantId: fresh.tenantId, actor: { type: fresh.actor.kind, id: fresh.actor.id }, action: 'payment.refund_requested',
        subject: { type: 'payment', id: current.id }, data: { refundId: reserved.refundId, submissionId, amountMinor: reserved.amountMinor, currency: reserved.currency },
        sourceEventId: 'evt_' + reserved.refundId.slice(4), occurredAt: new Date().toISOString(),
      })
      return reserved
    })
    if (reserved.status === 'succeeded' || reserved.status === 'failed') return reply(toRefundReceipt(reserved))
    const posted = await run(signal => reserved.providerRefundId
      ? refunds.read(current.providerIntentId, reserved.providerRefundId, signal)
      : refunds.create(current.providerIntentId, { reference: reserved.refundId, amountMinor: reserved.amountMinor, currency: reserved.currency }, signal))
    const result = providerRefund.safeParse(posted)
    if (!result.success) return providerUnavailable()
    const outbox = kernel.events.outbox
    if (!outbox) return providerUnavailable()
    const receipt = await outbox.transaction(scope, authority => content
      ? content.write(scope.tenantId, authority, tx => completeRefund(tx, refundScope, reserved, result.data))
      : completeRefund(authority, refundScope, reserved, result.data))
    return reply(receipt)
  })
}
