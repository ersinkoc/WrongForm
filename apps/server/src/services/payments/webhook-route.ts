import { v } from '@oxog/vld'
import { paymentQuoteAmountSchema, pluginIdSchema, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentPaymentIntentIdSchema } from '../../api/schemas/respondent.js'
import { readLimitedText } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { runPublishedContribution, servesPublication } from '../respondent/published-contributions.js'
import type { PublicationPluginKernel } from '../respondent/published-contributions.js'
import { paymentProviderBinding } from './provider-account.js'

const providerEvent = paymentQuoteAmountSchema.extend({
  kind: v.literal('verified'),
  binding: v.string().min(1).max(512),
  deliveryId: v.string().min(1).max(256),
  paymentId: respondentPaymentIntentIdSchema,
  providerIntentId: v.string().min(1).max(256),
  status: v.enum(['captured', 'failed', 'refunded']),
  originalAmountMinor: paymentQuoteAmountSchema.shape.amountMinor,
})

type ProviderEvent = v.infer<typeof providerEvent>

async function saveProviderEvent(tx: SqlExecutor, tenantId: string, provider: string, pluginId: string,
  installed: { readonly id: string; readonly version: string; readonly candidate: string | null },
  kernel: PublicationPluginKernel, event: ProviderEvent) {
  const [payment] = await tx.query(`
    SELECT p.consumed_by AS "submissionId", p.provider_binding AS binding, v.plugin_lock ->> $9 AS "lockedVersion"
    FROM core.payment_intents p
    LEFT JOIN core.form_versions v ON v.tenant_id = p.tenant_id AND v.form_id = p.form_id AND v.id = p.form_version_id
    WHERE p.tenant_id = $1 AND p.id = $2 AND p.provider = $3
      AND p.provider_intent_id = $4 AND p.currency = $5 AND p.amount_minor = $7
      AND (($6::text = 'refunded' AND $8::bigint <= p.amount_minor) OR ($6 <> 'refunded' AND $8 = p.amount_minor))
    FOR UPDATE OF p
  `, [tenantId, event.paymentId, provider, event.providerIntentId, event.currency, event.status,
    event.originalAmountMinor, event.amountMinor, pluginId])
  if (!payment) return
  const expected = paymentProviderBinding(tenantId, provider, installed.version, event.binding)
  const lockedVersion = typeof payment.lockedVersion === 'string' ? payment.lockedVersion : undefined
  const compatible = lockedVersion !== undefined && servesPublication(kernel, installed, lockedVersion)
    ? paymentProviderBinding(tenantId, provider, lockedVersion, event.binding)
    : undefined
  if (payment.binding !== expected && payment.binding !== compatible) return
  const [saved] = await tx.query(`
    INSERT INTO core.payment_provider_events (tenant_id, provider, delivery_id, payment_id, status, amount_minor, currency)
    SELECT $1, $2, $3, $4, $5, $6, $7
    WHERE NOT EXISTS (
      SELECT FROM core.payment_provider_events
      WHERE tenant_id = $1 AND payment_id = $4 AND (
        ($5 = 'failed') OR
        ($5 = 'captured' AND status IN ('captured', 'refunded')) OR
        ($5 = 'refunded' AND status = 'refunded' AND amount_minor >= $6)
      )
    )
    ON CONFLICT (tenant_id, provider, delivery_id) DO NOTHING RETURNING delivery_id
  `, [tenantId, provider, event.deliveryId, event.paymentId, event.status, event.amountMinor, event.currency])
  if (saved) return v.object({ submissionId: v.string().nullable() }).parse(payment)
}

function unauthorized(): never {
  throw new WfError('auth.unauthenticated', 'The payment notification could not be authenticated')
}

export function createPaymentWebhookRoute({ database, kernel, content }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'events' | 'isCurrentPlugin' | 'runsPublishedPlugin' | 'registries' | 'requests'> & {
    readonly configurations: Pick<WrongformKernel['configurations'], 'forTenant'>
  }
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute {
  async function installation(tx: SqlExecutor, tenantId: string, pluginId: string) {
    const [active] = await tx.query("SELECT id FROM core.tenants WHERE id = $1 AND status = 'active'", [tenantId])
    if (!active) return
    const selected = (await effectivePluginInstallations(tx, tenantId)).get(pluginId)
    if (selected && kernel.isCurrentPlugin?.(pluginId, selected.candidate)) return selected
  }
  return {
    path: '/api/public/v1/payments/{tenantId}/{provider}/webhook', method: 'post', operationId: 'receivePaymentProviderWebhook',
    summary: 'Receive a verified payment provider notification',
    parameters: [{ in: 'path', name: 'tenantId', required: true, schema: tenantIdSchema },
      { in: 'path', name: 'provider', required: true, schema: pluginIdSchema }],
    rateLimit: ({ clientIp }) => ({ namespace: 'payment-provider-webhook-ip', subject: clientIp ?? 'unavailable', limit: 120, windowMs: 60_000 }),
    responses: {
      204: { description: 'Notification recorded or ignored' }, 401: { description: 'Invalid notification proof' },
      413: { description: 'Notification exceeds the request budget' }, 429: { description: 'Too many requests' },
      503: { description: 'The payment provider or event storage is unavailable' },
    },
    async handler({ request, params, customDomain }) {
      const tenant = tenantIdSchema.safeParse(params.tenantId)
      const plugin = pluginIdSchema.safeParse(params.provider)
      if (customDomain || !tenant.success || !plugin.success) return unauthorized()
      const tenantId = tenant.data
      const pluginId = plugin.data
      const [provider, ...other] = kernel.registries.paymentProviders.byPlugin(pluginId)
      const handle = provider?.handleWebhook
      if (!provider || !handle || other.length) return unauthorized()
      const selected = await database.withTenant(tenantId, tx => installation(tx, tenantId, pluginId))
      if (!selected) return unauthorized()
      const raw = await readLimitedText(request, 262_144, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })).catch((error: unknown) => {
        if (error instanceof TypeError) return unauthorized()
        throw error
      })
      const context = { ...kernel.requests.require(), tenantId, actor: { kind: 'plugin', id: pluginId } } as const
      const result = await runPublishedContribution(request.signal, 10_000, signal => kernel.requests.run(context, async () => {
        const config = provider.configSchema.parse(await kernel.configurations.forTenant(pluginId, tenantId))
        return handle(new Request(request.url, { method: 'POST', headers: request.headers, body: raw, signal }), config, context.now)
      })).catch(() => { throw new WfError('plugin.unavailable', 'The published payment provider could not verify the notification') })
      if (result.kind === 'invalid') return unauthorized()
      if (result.kind === 'verified') {
        const event = providerEvent.parse(result)
        const outbox = kernel.events.outbox
        if (!outbox) throw new WfError('plugin.unavailable', 'Payment event storage is unavailable')
        await database.withTenant(tenantId, async authority => {
          const current = await installation(authority, tenantId, pluginId)
          if (!current || current.candidate !== selected.candidate || current.version !== selected.version || kernel.registries.paymentProviders.get(provider.fullName) !== provider) {
            throw new WfError('plugin.unavailable', 'The payment provider changed while verifying the notification')
          }
          const record = async (tx: SqlExecutor) => {
            const payment = await saveProviderEvent(tx, tenantId, provider.fullName, pluginId, selected, kernel, event)
            if (!payment) return
            await outbox.bind(tx, context).emit(`${pluginId}.payment.${event.status}`, {
              paymentId: event.paymentId, submissionId: payment.submissionId, amountMinor: event.amountMinor, currency: event.currency,
            }, { subject: { type: 'payment', id: event.paymentId } })
          }
          return content ? content.write(tenantId, authority, record) : record(authority)
        })
      }
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
