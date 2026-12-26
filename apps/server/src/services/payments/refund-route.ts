import { v } from '@oxog/vld'
import { paymentRefundIdSchema } from '@wrongform/builder-core/query'
import { appendAudit, can, paymentQuoteAmountSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { runPublishedContribution, servesPublication } from '../respondent/published-contributions.js'
import { paymentCreateIdempotency, paymentProviderBinding } from './provider-account.js'
import { completeRefund, providerRefund, readRefund, readRefundById, refundKeySchema, refundReceipt, reserveRefund, toRefundReceipt } from './refund-store.js'
import type { RefundBalance, RefundScope } from './refund-store.js'

const payment = paymentQuoteAmountSchema.extend({
  id: v.string(), provider: v.string(), providerIntentId: v.string(), binding: v.string(), workspaceId: v.string(),
  pluginLock: v.record(v.string()).nullable(),
})
const balance = paymentQuoteAmountSchema.extend({ refundedMinor: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) })
const input = v.strictObject({ amountMinor: paymentQuoteAmountSchema.shape.amountMinor.nullable() })
type RefundKernel = Pick<WrongformKernel, 'events' | 'isCurrentPlugin' | 'runsPublishedPlugin' | 'registries' | 'requests'> & {
  readonly configurations: Pick<WrongformKernel['configurations'], 'forTenant'>
}
type RefundContent = Pick<TenantContentRouter, 'write'>
type RefundPayment = v.infer<typeof payment>

async function loadRefundPayment(tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, submissionId: string, lock = false) {
  if (scope.actor.kind !== 'user' || !can(scope.permissions, 'tenant:manage')) {
    throw new WfError('auth.forbidden', 'Refunds require an organization manager')
  }
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [row] = await tx.query(`
    SELECT p.id, p.provider, p.provider_intent_id AS "providerIntentId", p.provider_binding AS binding,
      p.amount_minor::float8 AS "amountMinor", p.currency, f.workspace_id AS "workspaceId", v.plugin_lock AS "pluginLock"
    FROM core.payment_intents p
    LEFT JOIN core.form_versions v ON v.tenant_id = p.tenant_id AND v.form_id = p.form_id AND v.id = p.form_version_id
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

async function selectProvider(kernel: RefundKernel, authority: SqlExecutor, tenantId: string, current: RefundPayment) {
  const provider = kernel.registries.paymentProviders.get(current.provider)
  if (!provider) return providerUnavailable()
  const selected = (await effectivePluginInstallations(authority, tenantId)).get(provider.pluginId)
  if (!selected || !kernel.isCurrentPlugin?.(provider.pluginId, selected.candidate)) return providerUnavailable()
  return { provider, selected }
}

function providerRunner(signal: AbortSignal) {
  return <Result>(call: (signal: AbortSignal) => Promise<Result>) => runPublishedContribution(signal, 10_000, call).catch(providerUnavailable)
}

async function openRefunds(kernel: RefundKernel, request: Request, tenantId: string, current: RefundPayment,
  { provider, selected }: Awaited<ReturnType<typeof selectProvider>>) {
  const run = providerRunner(request.signal)
  const account = await run(async signal => provider.checkoutAccount(
    provider.configSchema.parse(await kernel.configurations.forTenant(provider.pluginId, tenantId)), signal))
  const lockedVersion = current.pluginLock?.[provider.pluginId]
  const expected = paymentProviderBinding(tenantId, current.provider, selected.version, account.binding)
  const compatible = lockedVersion !== undefined && servesPublication(kernel, selected, lockedVersion)
    ? paymentProviderBinding(tenantId, current.provider, lockedVersion, account.binding)
    : undefined
  if (!account.refunds || (current.binding !== expected && current.binding !== compatible)) {
    return providerUnavailable()
  }
  return { run, refunds: account.refunds }
}

function refundResponse(receipt: v.infer<typeof refundReceipt>) {
  return jsonResponse(receipt, 200, { 'Cache-Control': 'no-store' })
}

async function saveProviderRefund(kernel: RefundKernel, content: RefundContent | undefined, scope: FormScope, paymentId: string,
  refund: Parameters<typeof completeRefund>[2], value: unknown) {
  const result = providerRefund.safeParse(value)
  const outbox = kernel.events.outbox
  if (!result.success || !outbox) return providerUnavailable()
  const record = (tx: SqlExecutor) => completeRefund(tx, [scope.tenantId, paymentId], refund, result.data)
  return refundResponse(await outbox.transaction(scope, authority => content ? content.write(scope.tenantId, authority, record) : record(authority)))
}

export function createPaymentRefundRoute(kernel: RefundKernel, content?: RefundContent): HttpRoute {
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
    const initial = await withScope(async (tx, scope, authority) => {
      const current = await loadRefundPayment(tx, scope, authority, submissionId)
      const refundScope: RefundScope = [scope.tenantId, current.id, requestHash]
      const previous = await readRefund(tx, refundScope, requested)
      if (previous?.status === 'failed' || previous?.status === 'succeeded') return { receipt: toRefundReceipt(previous) }
      return { current, previous, scope, refundScope, ...await selectProvider(kernel, authority, scope.tenantId, current) }
    })
    if ('receipt' in initial) return refundResponse(initial.receipt)
    const { current, scope, refundScope, provider, selected, previous } = initial

    const { run, refunds } = await openRefunds(kernel, request, scope.tenantId, current, initial)
    const policy = paymentCreateIdempotency.safeParse(refunds.createIsIdempotent)
    if (!policy.success) return providerUnavailable()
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
      const reserved = await reserveRefund(tx, refundScope, requested, snapshot, policy.data)
      if (reserved.status === 'reserved') await appendAudit(authority, {
        tenantId: fresh.tenantId, actor: { type: fresh.actor.kind, id: fresh.actor.id }, action: 'payment.refund_requested',
        subject: { type: 'payment', id: current.id }, data: { refundId: reserved.refundId, submissionId, amountMinor: reserved.amountMinor, currency: reserved.currency },
        sourceEventId: 'evt_' + reserved.refundId.slice(4), occurredAt: new Date().toISOString(),
      })
      return reserved
    })
    if (reserved.status === 'succeeded' || reserved.status === 'failed') return refundResponse(toRefundReceipt(reserved))
    const posted = await run(signal => reserved.providerRefundId
      ? refunds.read(current.providerIntentId, reserved.providerRefundId, signal)
      : refunds.create(current.providerIntentId, { reference: reserved.refundId, amountMinor: reserved.amountMinor, currency: reserved.currency }, signal))
    return saveProviderRefund(kernel, content, scope, current.id, reserved, posted)
  })
}

export function createPaymentRefundRefreshRoute(kernel: RefundKernel, content?: RefundContent): HttpRoute {
  const withScope = withFormScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/payment/refunds/{refundId}/refresh', method: 'post', operationId: 'refreshSubmissionRefund',
    summary: 'Check the provider status of a recorded refund', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema },
      { in: 'path', name: 'refundId', required: true, schema: paymentRefundIdSchema }],
    body: v.strictObject({}), maxBodyBytes: 64,
    responses: {
      200: { description: 'Recorded refund state', schema: refundReceipt }, 403: { description: 'Refund authority is required' },
      404: { description: 'No accessible refund on the response' }, 409: { description: 'The refund could not yet be confirmed' },
      503: { description: 'The payment provider or refund storage is unavailable' },
    },
  }, async ({ request, params }) => {
    const id = submissionIdSchema.parse(params.id)
    const refundId = paymentRefundIdSchema.parse(params.refundId)
    const initial = await withScope(async (tx, scope, authority) => {
      const current = await loadRefundPayment(tx, scope, authority, id)
      const refund = await readRefundById(tx, [scope.tenantId, current.id], refundId)
      if (!refund) throw new WfError('payment.not_found', 'The response has no matching refund')
      if (refund.status === 'succeeded' || refund.status === 'failed') return { receipt: toRefundReceipt(refund) }
      if (!refund.providerRefundId && !refund.canReconcile) {
        throw new WfError('conflict.refund_pending', 'The provider refund ID is not yet available')
      }
      return { current, refund, scope, ...await selectProvider(kernel, authority, scope.tenantId, current) }
    })
    if ('receipt' in initial) return refundResponse(initial.receipt)
    const { current, refund, scope } = initial
    const { run, refunds } = await openRefunds(kernel, request, scope.tenantId, current, initial)
    const { providerRefundId } = refund
    if (!providerRefundId) {
      const { reconcile } = refunds
      const result = reconcile && await run(signal => reconcile(current.providerIntentId, refund.refundId, signal))
      if (result?.status !== 'succeeded') throw new WfError('conflict.refund_pending', 'The provider has not confirmed the original refund')
      return saveProviderRefund(kernel, content, scope, current.id, refund, result)
    }
    const result = await run(signal => refunds.read(current.providerIntentId, providerRefundId, signal))
    return saveProviderRefund(kernel, content, scope, current.id, refund, result)
  })
}
