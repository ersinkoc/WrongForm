import { createHmac, createSecretKey, hkdfSync, randomInt, timingSafeEqual } from 'node:crypto'
import { v } from '@oxog/vld'
import { createOpaqueToken, currentKey, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type {
  DatabasePools, InstallationKeySource, RequestContextStore, SecretKeyRing, SqlExecutor, TenantContentRouter,
  WrongformKernelOptions,
} from '@wrongform/kernel'
import {
  checkVerificationSchema, confirmedVerificationSchema, respondentSessionIdSchema, startVerificationSchema, verificationChannelSchema,
} from '../../api/schemas/respondent.js'
import type { VerificationChannel } from '../../api/schemas/respondent.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from './session-access.js'
import type { StoredRespondent } from './session-access.js'
import { verificationField } from './verification-fields.js'
import { contactScope, sealVerifiedContact } from './verified-contact.js'
import type { ContactKeys } from './verified-contact.js'

export interface VerificationDelivery {
  readonly notify: NonNullable<WrongformKernelOptions['platformNotify']>
  ready(): Promise<boolean>
}

const windowMs = 10 * 60 * 1_000
const hourMs = 60 * 60 * 1_000
const noStore = { 'Cache-Control': 'no-store' }
const failures = v.object({ verification_failures: v.number().int().min(0).max(5) })
const challenge = v.object({
  nonce: opaqueTokenSchema, code_hash: v.string().regex(/^[a-f0-9]{64}$/u),
  recipient_ciphertext: v.custom<Uint8Array>(value => value instanceof Uint8Array), key_version: v.number().int().positive(),
})
const destinations = { email: v.email().max(254), phone: v.string().regex(/^\+[1-9][0-9]{1,14}$/u) }
const parameters = [
  { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
  { in: 'path', name: 'channel', required: true, schema: verificationChannelSchema },
] as const

interface Scope {
  readonly tenantId: string
  readonly id: string
  readonly channel: VerificationChannel
}

function scopeOf(respondent: StoredRespondent, channel: VerificationChannel): Scope {
  return { tenantId: respondent.link.tenantId, id: respondent.session.id, channel }
}

function address({ tenantId, id, channel }: Scope, nonce: string) {
  return { tenantId, owner: 'respondent-verification', name: id + ':' + channel + ':' + nonce }
}

function availableField(respondent: StoredRespondent, channel: VerificationChannel) {
  const field = verificationField(respondent.form.schema, channel)
  if (!field) throw new WfError('validation.respondent_verification_field', 'The published form does not verify this channel')
  if (respondent.verified[channel] !== undefined) throw new WfError('conflict.respondent_verified', 'This field is already verified')
  return field
}

function validatedDestination(channel: VerificationChannel, value: unknown): string | undefined {
  const parsed = destinations[channel].safeParse(value)
  if (!parsed.success) return undefined
  if (channel === 'phone') return parsed.data
  const domain = parsed.data.lastIndexOf('@') + 1
  return parsed.data.slice(0, domain) + parsed.data.slice(domain).toLowerCase()
}

async function remainingAttempts(tx: SqlExecutor, scope: Scope): Promise<void> {
  const [row] = await tx.query('SELECT verification_failures FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [scope.tenantId, scope.id])
  if (failures.parse(row).verification_failures >= 5) throw new WfError('respondent.verification_attempts_exhausted', 'This form session has no verification attempts left')
}

async function activeChallenge(tx: SqlExecutor, { tenantId, id, channel }: Scope, now: Date) {
  const [row] = await tx.query(`
    SELECT nonce, code_hash, recipient_ciphertext, key_version FROM core.respondent_verifications
    WHERE tenant_id = $1 AND session_id = $2 AND channel = $3 AND expires_at > $4 AND closed_at IS NULL
  `, [tenantId, id, channel, now])
  return row ? challenge.parse(row) : undefined
}

async function closeChallenge(tx: SqlExecutor, { tenantId, id, channel }: Scope, nonce: string, now: Date): Promise<void> {
  await tx.query(`
    UPDATE core.respondent_verifications SET closed_at = GREATEST($5, issued_at)
    WHERE tenant_id = $1 AND session_id = $2 AND channel = $3 AND nonce = $4 AND closed_at IS NULL
  `, [tenantId, id, channel, nonce, now])
}

export function createRespondentVerificationRoutes({ database, requests, secretKeys, masterKey, delivery, contactKeys, content }: {
  readonly database: DatabasePools
  readonly requests: RequestContextStore
  readonly secretKeys: SecretKeyRing
  readonly masterKey: InstallationKeySource
  readonly contactKeys?: ContactKeys
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly delivery: Readonly<Partial<Record<VerificationChannel, VerificationDelivery>>>
}): readonly HttpRoute[] {
  const key = createSecretKey(Buffer.from(hkdfSync('sha256', currentKey(masterKey), 'wrongform', 'wrongform.respondent-verification.v1', 32)))
  const digest = ({ tenantId, id, channel }: Scope, nonce: string, code: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, id, channel, nonce, code])).digest()
  const matches = (scope: Scope, proof: v.infer<typeof challenge>, code: string) =>
    timingSafeEqual(digest(scope, proof.nonce, code), Buffer.from(proof.code_hash, 'hex'))
  const sessionOptions = { ...(contactKeys && { contactKeys }), ...(content && { content }) }

  return [jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/verify/{channel}/start', method: 'post', operationId: 'startRespondentVerification',
    summary: 'Send a form contact verification code', parameters, body: startVerificationSchema, maxBodyBytes: 2_048,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-verify-start-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs }),
    responses: {
      204: { description: 'Verification code accepted for delivery' }, 401: { description: 'Invalid form session' },
      409: { description: 'Already verified' }, 410: { description: 'Closed form link' },
      422: { description: 'Invalid destination or unconfigured field' }, 429: { description: 'Too many requests' },
      503: { description: 'The delivery channel is unavailable' },
    },
  }, async ({ request, params, consumeRateLimit, customDomain }, input) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const channel = verificationChannelSchema.parse(params.channel)
    const { now } = requests.require()
    const unavailable = () => new WfError('plugin.unavailable', 'The verification channel is unavailable')
    const { scope, nonce, channelDelivery, message } = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent) => {
      const { key: field } = availableField(respondent, channel)
      const scope = scopeOf(respondent, channel)
      const to = validatedDestination(channel, input.value)
      if (!to || (respondent.session.lockedKeys.includes(field) && validatedDestination(channel, respondent.session.initialValues[field]) !== to)) {
        throw new WfError('validation.respondent_verification_destination', 'Use the contact value allowed for this field')
      }
      await remainingAttempts(tx, scope)
      const channelDelivery = delivery[channel]
      if (!channelDelivery || !await channelDelivery.ready()) throw unavailable()
      await consumeRateLimit({ namespace: 'respondent-verify-channel', subject: id + ':' + channel, limit: 3, windowMs: hourMs })
      const before = await activeChallenge(tx, scope, now)
      const nonce = createOpaqueToken()
      let code: string
      do { code = String(randomInt(1_000_000)).padStart(6, '0') } while (before && matches(scope, before, code))
      const { ciphertext, keyVersion } = secretKeys.encrypt(address(scope, nonce), to)
      const expiresAt = new Date(Math.min(now.getTime() + windowMs, respondent.session.expiresAt.getTime()))
      await tx.query(`
        INSERT INTO core.respondent_verifications
          (tenant_id, session_id, channel, nonce, code_hash, recipient_ciphertext, key_version, issued_at, expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT (tenant_id, session_id, channel) DO UPDATE SET nonce = EXCLUDED.nonce, code_hash = EXCLUDED.code_hash,
          recipient_ciphertext = EXCLUDED.recipient_ciphertext, key_version = EXCLUDED.key_version,
          issued_at = EXCLUDED.issued_at, expires_at = EXCLUDED.expires_at, closed_at = NULL
      `, [scope.tenantId, id, channel, nonce, digest(scope, nonce, code).toString('hex'), ciphertext, keyVersion, now, expiresAt])
      return { scope, nonce, channelDelivery, message: { to, locale: respondent.session.locale, template: 'form-verification-code', data: { code } } }
    }, sessionOptions)
    try {
      await channelDelivery.notify.send(message)
    } catch {
      await database.withTenant(scope.tenantId, authority => content
        ? content.write(scope.tenantId, authority, tx => closeChallenge(tx, scope, nonce, now))
        : closeChallenge(authority, scope, nonce, now))
      throw unavailable()
    }
    return new Response(null, { status: 204, headers: noStore })
  }), jsonBodyRoute({
    path: '/api/public/v1/sessions/{id}/verify/{channel}/check', method: 'post', operationId: 'checkRespondentVerification',
    summary: 'Verify the form contact code', parameters, body: checkVerificationSchema, maxBodyBytes: 1_024,
    rateLimit: ({ clientIp }) => ({ namespace: 'respondent-verify-check-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs }),
    responses: {
      200: { description: 'Verified value and field key', schema: confirmedVerificationSchema }, 401: { description: 'Invalid form session' },
      409: { description: 'Already verified' }, 410: { description: 'Closed form link' },
      422: { description: 'Invalid or expired code' }, 429: { description: 'Too many attempts' },
    },
  }, async ({ request, params, customDomain }, { code }) => {
    const id = respondentSessionIdSchema.parse(params.id)
    const channel = verificationChannelSchema.parse(params.channel)
    const { now } = requests.require()
    const verified = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent, _linkAtLimit, authority) => {
      const field = availableField(respondent, channel)
      const scope = scopeOf(respondent, channel)
      await remainingAttempts(tx, scope)
      const pending = await activeChallenge(tx, scope, now)
      if (!pending) return undefined
      if (!matches(scope, pending, code)) {
        await tx.query(`
          UPDATE core.respondent_sessions SET verification_failures = verification_failures + 1
          WHERE tenant_id = $1 AND id = $2
        `, [scope.tenantId, id])
        return undefined
      }
      const value = secretKeys.decrypt(address(scope, pending.nonce), pending.recipient_ciphertext, pending.key_version)
      await closeChallenge(tx, scope, pending.nonce, now)
      const stored = field.sensitive ? await sealVerifiedContact(authority, contactScope(respondent), channel, value, contactKeys,
        tx === authority ? undefined : { create: false }) : value
      await tx.query(`
        UPDATE core.respondent_sessions SET verified = verified || $3::jsonb WHERE tenant_id = $1 AND id = $2
      `, [scope.tenantId, id, { [channel]: stored }])
      return { fieldKey: field.key, value, verified: { ...respondent.verified, [channel]: value } }
    }, sessionOptions)
    if (!verified) throw new WfError('validation.respondent_verification_code', 'The verification code is invalid or expired')
    return jsonResponse(verified, 200, noStore)
  })]
}
