import { createHmac, createSecretKey, hkdfSync } from 'node:crypto'
import { createCache } from '@oxog/cachekeeper'
import { v } from '@oxog/vld'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'

const HOUR_MS = 3_600_000
const MAX_POSTGRES_INT = 2_147_483_647
const positiveInt = v.number().int().positive().max(MAX_POSTGRES_INT)
const ruleSchema = v.strictObject({
  namespace: v.enum([
    'password-recovery-ip', 'password-recovery-account', 'password-recovery-browser',
    'api', 'login', 'login-ip', 'password-change-ip', 'password-change-session', 'oidc-providers-ip', 'oidc-start-ip', 'oidc-callback-ip', 'saml-providers-ip', 'saml-metadata-ip', 'saml-start-ip', 'saml-acs-ip', 'scim-discovery-ip', 'scim-directory-ip', 'magic', 'magic-ip', 'mfa', 'mfa-ip', 'passkey-management', 'passkey-auth-ip', 'invitation-ip', 'domain-verify',
    'respondent-start-ip', 'respondent-start-link', 'respondent-proof-ip', 'respondent-proof-link', 'respondent-resume-mail-ip', 'respondent-resume-mail-session',
    'respondent-resume-mail-recipient', 'respondent-resume-open-ip', 'respondent-resume-redeem-ip',
    'respondent-verify-start-ip', 'respondent-verify-check-ip', 'respondent-verify-channel',
    'respondent-analytics-ip', 'respondent-submit-ip', 'respondent-payment-quote-ip', 'respondent-payment-quote-session', 'respondent-receipt-ip', 'respondent-remote-ip', 'respondent-remote-session', 'respondent-upload-ip', 'respondent-upload-session',
    'respondent-map-tile-ip', 'respondent-map-tile-session', 'respondent-map-search-ip', 'respondent-map-search-session',
    'respondent-payment-intent-ip', 'respondent-payment-intent-session',
    'payment-provider-webhook-ip',
    'response-edit-options', 'respondent-edit-ip', 'correction-recovery-ip', 'correction-recovery-task', 'correction-recovery-recipient',
    'document-render', 'document-batch', 'document-verify-ip', 'document-preview', 'pdf-source-upload', 'response-export-create',
    'digitize-job', 'digitize-events', 'response-analysis-preview', 'ai-settings-connection', 'ai-generation-catalog', 'tenant-script-preview-user', 'tenant-script-preview-tenant', 'workflow-tracking-ip', 'workflow-action-ip',
    'workflow-action-recovery-ip', 'workflow-action-recovery-task', 'workflow-action-recovery-recipient',
    'tracking-recovery-ip', 'tracking-recovery-response', 'tracking-recovery-recipient',
  ]),
  subject: v.string().min(1),
  limit: positiveInt,
  windowMs: positiveInt,
})
const decisionSchema = v.strictObject({
  allowed: v.boolean(),
  remaining: v.number().int().min(0),
  resetAfterMs: positiveInt,
})

export type RateLimitRule = Readonly<v.infer<typeof ruleSchema>>
export type RateLimitDecision = Readonly<v.infer<typeof decisionSchema>> & { readonly limit: number }

export interface RateLimiter {
  consume(rule: RateLimitRule): Promise<RateLimitDecision>
  prune(): Promise<void>
}

export interface RateLimiterOptions {
  readonly secret: Uint8Array
  readonly maxWindowMs?: number
}

const consumeSql = `
  WITH clock AS MATERIALIZED (
    SELECT date_trunc('milliseconds', clock_timestamp()) AS tick
  ),
  recent AS MATERIALIZED (
    SELECT window_start, count
    FROM core.rate_limit_buckets CROSS JOIN clock
    WHERE key = $1 AND window_start > tick - $3::integer * interval '1 millisecond'
  ),
  total AS (
    SELECT COALESCE(sum(count), 0) AS used FROM recent
  ),
  admitted AS (
    INSERT INTO core.rate_limit_buckets AS bucket (key, window_start, count)
    SELECT $1, tick, 1 FROM clock CROSS JOIN total
    WHERE used < $2::integer
    ON CONFLICT (key, window_start) DO UPDATE SET count = bucket.count + 1
    RETURNING 1
  ),
  next_slot AS (
    SELECT window_start
    FROM (SELECT window_start, sum(count) OVER (ORDER BY window_start) AS expires FROM recent) AS ordered
    CROSS JOIN total
    WHERE expires >= GREATEST(1, used - $2::integer + 1)
    ORDER BY window_start LIMIT 1
  )
  SELECT EXISTS (SELECT FROM admitted) AS allowed,
    GREATEST(0, $2::integer - used - (SELECT count(*) FROM admitted))::integer AS remaining,
    GREATEST(1, $3::integer + COALESCE(ceil(EXTRACT(epoch FROM ((SELECT window_start FROM next_slot) - tick)) * 1000), 0))
      ::integer AS "resetAfterMs"
  FROM clock CROSS JOIN total
`

export function createRateLimiter(
  db: Pick<DatabasePools, 'withPlatform'>,
  { secret, maxWindowMs = HOUR_MS }: RateLimiterOptions,
): RateLimiter {
  if (secret.byteLength !== 32 || !positiveInt.safeParse(maxWindowMs).success) {
    throw new WfError('rate_limit.invalid_config', 'Invalid rate limit configuration')
  }
  const derived = hkdfSync('sha256', secret, 'wrongform', 'wrongform.rate-limit.v1', 32)
  const key = createSecretKey(Buffer.from(derived))
  const denied = createCache<{ readonly nextSlot: number; readonly cacheUntil: number }>({
    strategy: 'lru', maxSize: 4096, ttl: 1000, checkInterval: 0,
  })
  return {
    async consume(input) {
      const verified = ruleSchema.safeParse(input)
      if (!verified.success || verified.data.windowMs > maxWindowMs) {
        throw new WfError('rate_limit.invalid_rule', 'Invalid rate limit rule')
      }
      const { namespace, subject, limit, windowMs } = verified.data
      const digest = createHmac('sha256', key).update(namespace).update('\0').update(subject).digest('hex')
      const bucket = `${namespace}:${digest}`
      const cacheKey = `${bucket}:${limit}:${windowMs}`
      const startedAt = performance.now()
      const cached = denied.get(cacheKey)
      if (cached && cached.cacheUntil > startedAt) {
        return { allowed: false, limit, remaining: 0, resetAfterMs: Math.ceil(cached.nextSlot - startedAt) }
      }
      const decision = await db.withPlatform('rateLimit', async sql => {
        // The counter read needs a new snapshot after waiting for the previous writer.
        await sql.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
        await sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [bucket])
        const [row] = await sql.query(consumeSql, [bucket, limit, windowMs])
        return decisionSchema.parse(row)
      })
      if (!decision.allowed) {
        const nextSlot = startedAt + decision.resetAfterMs
        const decidedAt = performance.now()
        const ttl = Math.min(1000, nextSlot - decidedAt)
        if (ttl > 0) denied.set(cacheKey, { nextSlot, cacheUntil: decidedAt + ttl }, { ttl })
      }
      return { ...decision, limit }
    },
    async prune() {
      await db.withPlatform('rateLimit', sql => sql.query(`
        DELETE FROM core.rate_limit_buckets
        WHERE window_start <= date_trunc('milliseconds', statement_timestamp()) - $1::integer * interval '1 millisecond'
      `, [maxWindowMs]))
    },
  }
}

export function startRateLimitCleanup(limiter: Pick<RateLimiter, 'prune'>, reportFailure: () => void): () => Promise<void> {
  let active: Promise<void> | undefined
  const run = () => {
    active ??= Promise.resolve().then(() => limiter.prune())
      .catch(() => reportFailure())
      .finally(() => { active = undefined })
  }
  const timer = setInterval(run, HOUR_MS).unref()
  run()
  return async () => {
    clearInterval(timer)
    await active
  }
}
