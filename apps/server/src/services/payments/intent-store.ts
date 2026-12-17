import { randomUUID } from 'node:crypto'
import { v } from '@oxog/vld'
import { newId } from '@wrongform/kernel'
import type { SecretKeyRing, SqlExecutor } from '@wrongform/kernel'
import { canonicalJsonHash } from '../canonical-json.js'

interface PaymentScope {
  readonly tenantId: string
  readonly sessionId: string
  readonly formId: string
  readonly formVersionId: string
  readonly providerBinding: string
}

interface PaymentQuote {
  readonly fieldId: string
  readonly fieldPath: readonly (string | number)[]
  readonly provider: string
  readonly amountMinor: number
  readonly currency: string
  readonly mode: 'capture' | 'authorize'
  readonly description: string
}

export const checkoutClientSchema = v.union([
  v.strictObject({ kind: v.literal('secret'), value: v.string().min(1).max(4096) }),
  v.strictObject({ kind: v.literal('redirect'), url: v.string().max(4096).refine(value => {
    const url = URL.parse(value)
    return url?.protocol === 'https:' && url.username === '' && url.password === ''
  }, 'Expected an HTTPS checkout URL') }),
])

type CheckoutClient = v.infer<typeof checkoutClientSchema>
type ClaimedIntent = { readonly kind: 'claimed'; readonly id: string; readonly token: string }
type ReadyIntent = { readonly kind: 'ready'; readonly id: string; readonly client: CheckoutClient; readonly expiresAt: Date }
type ClaimResult = ClaimedIntent | ReadyIntent | { readonly kind: 'pending' } | { readonly kind: 'unavailable' }

interface ProviderCheckout {
  readonly providerIntentId: string
  readonly client: CheckoutClient
  readonly expiresAt: Date
}

const intentId = v.strictObject({ id: v.string() })
const payableIntent = intentId.extend({ providerIntentId: v.string() })
const reservationState = intentId.extend({
  pending: v.boolean(),
  ready: v.boolean(),
  expiresAt: v.date().nullable(),
  ciphertext: v.instanceof(Uint8Array).nullable(),
  keyVersion: v.number().int().positive().nullable(),
})

type PayableIntent = v.infer<typeof payableIntent>

const scopeFilter = 'tenant_id = $1 AND session_id = $2 AND quote_hash = $3'
const boundFilter = `${scopeFilter} AND provider_binding = $4`
const payableFilter = `${boundFilter} AND id = $5 AND consumed_by IS NULL AND expires_at > statement_timestamp()`

function scopeParameters(scope: PaymentScope, quote: PaymentQuote) {
  const { tenantId, sessionId, formId, formVersionId } = scope
  return [tenantId, sessionId, canonicalJsonHash({ formId, formVersionId, quote }), scope.providerBinding] as const
}

function clientAddress({ tenantId }: PaymentScope, id: string) {
  return { tenantId, owner: 'core-payment-intent', name: id }
}

export function createPaymentIntentStore(keys: SecretKeyRing) {
  return {
    async claim(tx: SqlExecutor, scope: PaymentScope, quote: PaymentQuote, createIsIdempotent = true): Promise<ClaimResult> {
      const parameters = scopeParameters(scope, quote)
      const token = randomUUID()
      const [claimed] = await tx.query(`
        INSERT INTO core.payment_intents AS intent (
          tenant_id, session_id, quote_hash, provider_binding, id, form_id, form_version_id, provider,
          amount_minor, currency, mode, claim_token, claim_until, create_is_idempotent
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, statement_timestamp() + interval '60 seconds', $13)
        ON CONFLICT (tenant_id, session_id, quote_hash) DO UPDATE
        SET claim_token = EXCLUDED.claim_token,
            claim_until = LEAST(EXCLUDED.claim_until, intent.created_at + interval '15 minutes')
        WHERE intent.tenant_id = $1 AND intent.session_id = $2 AND intent.quote_hash = $3 AND intent.provider_binding = $4
          AND intent.create_is_idempotent AND EXCLUDED.create_is_idempotent
          AND intent.claim_until <= statement_timestamp() AND intent.created_at > statement_timestamp() - interval '15 minutes'
        RETURNING id`, [...parameters, newId('pmt'), scope.formId, scope.formVersionId, quote.provider,
        quote.amountMinor, quote.currency, quote.mode, token, createIsIdempotent])
      if (claimed) return { kind: 'claimed', ...intentId.parse(claimed), token }

      const [existing] = await tx.query(`
        SELECT id, coalesce(claim_until > statement_timestamp(), false) AS pending,
               (consumed_by IS NULL AND coalesce(expires_at > statement_timestamp(), false)) AS ready,
               expires_at AS "expiresAt", client_ciphertext AS ciphertext, client_key_version AS "keyVersion"
        FROM core.payment_intents WHERE ${boundFilter}`, parameters)
      if (!existing) return { kind: 'unavailable' }
      const state = reservationState.parse(existing)
      if (state.pending) return { kind: 'pending' }
      if (!state.ready || state.expiresAt === null || state.ciphertext === null || state.keyVersion === null) return { kind: 'unavailable' }
      const cleartext = keys.decrypt(clientAddress(scope, state.id), state.ciphertext, state.keyVersion)
      return { kind: 'ready', id: state.id, client: checkoutClientSchema.parse(JSON.parse(cleartext)), expiresAt: state.expiresAt }
    },

    async complete(tx: SqlExecutor, scope: PaymentScope, quote: PaymentQuote, claim: ClaimedIntent,
      checkout: ProviderCheckout): Promise<ReadyIntent | null> {
      const client = checkoutClientSchema.parse(checkout.client)
      const providerIntentId = v.string().min(1).max(256).parse(checkout.providerIntentId)
      const expiresAt = v.date().parse(checkout.expiresAt)
      const { ciphertext, keyVersion } = keys.encrypt(clientAddress(scope, claim.id), JSON.stringify(client))
      const [saved] = await tx.query(`
        UPDATE core.payment_intents SET claim_token = NULL, claim_until = NULL, provider_intent_id = $7,
          client_ciphertext = $8, client_key_version = $9, expires_at = $10
        WHERE ${boundFilter} AND id = $5 AND claim_token = $6 AND claim_until > statement_timestamp()
          AND $10::timestamptz > statement_timestamp()
        RETURNING id`, [...scopeParameters(scope, quote), claim.id, claim.token, providerIntentId, ciphertext, keyVersion, expiresAt])
      return saved ? { kind: 'ready', id: claim.id, client, expiresAt } : null
    },

    async getPayable(tx: SqlExecutor, scope: PaymentScope, quote: PaymentQuote, id: string): Promise<PayableIntent | null> {
      const [row] = await tx.query(`
        SELECT id, provider_intent_id AS "providerIntentId" FROM core.payment_intents WHERE ${payableFilter}`,
      [...scopeParameters(scope, quote), id])
      return row ? payableIntent.parse(row) : null
    },

    async consume(tx: SqlExecutor, scope: PaymentScope, quote: PaymentQuote, intent: PayableIntent, submissionId: string): Promise<boolean> {
      const [saved] = await tx.query(`
        UPDATE core.payment_intents SET consumed_by = $7
        WHERE ${payableFilter} AND provider_intent_id = $6 RETURNING id`,
      [...scopeParameters(scope, quote), intent.id, intent.providerIntentId, submissionId])
      return saved !== undefined
    },
  }
}
