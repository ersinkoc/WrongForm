import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { writeIdentityAudit } from './audit.js'
import { unscopedLoginMethod } from './federated-session-scope.js'
import { managementSessionExpiry } from './session-expiry.js'
import { hasActiveTotp } from './session-policy.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const identity = {
  userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  sessionId: v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u),
}
const originSchema = v.string().max(2048).refine(value => {
  const url = URL.parse(value)
  return url !== null && value === url.origin && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))
}, 'Expected the installation WebAuthn origin.')
const scopeSchema = v.discriminatedUnion('purpose', [
  v.strictObject({ purpose: v.literal('authentication'), origin: originSchema }),
  v.strictObject({ purpose: v.literal('registration'), origin: originSchema, ...identity }),
  v.strictObject({ purpose: v.literal('mfa'), origin: originSchema, ...identity }),
])
export type PasskeyChallengeScope = v.infer<typeof scopeSchema>
type Verification<Result> = { readonly verified: true; readonly value: Result } | { readonly verified: false }

function unavailable() {
  return new WfError('auth.invalid_passkey_challenge', 'The passkey challenge is unavailable')
}

function checkedScope(input: PasskeyChallengeScope) {
  const parsed = scopeSchema.safeParse(input)
  if (!parsed.success) throw unavailable()
  return parsed.data
}

async function currentSession(tx: SqlExecutor, scope: PasskeyChallengeScope, mfaRequiredForPlatformAdmins: boolean, tokenHash: string | null = null) {
  if (scope.purpose === 'authentication') return
  const invalidSession = tokenHash === null ? unavailable : () => new WfError('auth.unauthenticated', 'Authentication is required')
  const [account] = await tx.query("SELECT id FROM core.users WHERE id = $1 AND status = 'active' FOR KEY SHARE", [scope.userId])
  if (!account) throw invalidSession()
  const [present] = await tx.query(`
    SELECT s.id, GREATEST(s.created_at, s.mfa_verified_at) > statement_timestamp() - INTERVAL '10 minutes' AS recent
    FROM core.sessions s
    JOIN core.users u ON u.id = s.user_id AND u.status = 'active'
    CROSS JOIN LATERAL (SELECT ($4::boolean AND u.is_platform_admin) OR ${hasActiveTotp} AS mfa_required) policy
    WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
      AND ($5::text IS NULL OR s.token_hash = $5)
      AND ($3::text = 'registration' AND ${unscopedLoginMethod} AND (NOT policy.mfa_required OR s.mfa_verified_at IS NOT NULL)
        OR $3 = 'mfa' AND policy.mfa_required AND s.mfa_verified_at IS NULL AND s.primary_method IN ('password','magic-link'))
    FOR UPDATE OF s
  `, [scope.sessionId, scope.userId, scope.purpose, mfaRequiredForPlatformAdmins, tokenHash])
  if (!present) throw invalidSession()
  if (scope.purpose === 'registration' && present.recent !== true) {
    throw new WfError('auth.passkey_reauthentication_required', 'Sign in again before changing your passkeys')
  }
}

function session(scope: PasskeyChallengeScope) {
  return scope.purpose === 'authentication' ? [null, null] as const : [scope.userId, scope.sessionId] as const
}

export function createPasskeyChallenges(database: Pick<DatabasePools, 'withPlatform'>,
  { mfaRequiredForPlatformAdmins = true }: { readonly mfaRequiredForPlatformAdmins?: boolean } = {}) {
  return {
    async requireRecentManagementSession(tx: SqlExecutor, scope: Extract<PasskeyChallengeScope, { purpose: 'registration' }>, token: string) {
      if (!opaqueTokenSchema.safeParse(token).success) throw new WfError('auth.unauthenticated', 'Authentication is required')
      await currentSession(tx, checkedScope(scope), mfaRequiredForPlatformAdmins, digestOpaqueToken(token))
    },
    async issue(input: PasskeyChallengeScope): Promise<string> {
      const scope = checkedScope(input)
      const challenge = createOpaqueToken()
      await database.withPlatform('identity', async tx => {
        await currentSession(tx, scope, mfaRequiredForPlatformAdmins)
        await tx.query(`
          INSERT INTO core.passkey_challenges (challenge_hash, purpose, origin, user_id, session_id, expires_at)
          VALUES ($1, $2, $3, $4, $5, statement_timestamp() + INTERVAL '5 minutes')
        `, [digestOpaqueToken(challenge), scope.purpose, scope.origin, ...session(scope)])
      })
      return challenge
    },
    async consume<Result>(input: PasskeyChallengeScope, challenge: string, verify: (tx: SqlExecutor) => Promise<Verification<Result>>): Promise<Result> {
      const scope = checkedScope(input)
      if (!opaqueTokenSchema.safeParse(challenge).success) throw unavailable()
      let rejectedAssertion: WfError | undefined
      try {
        return await database.withPlatform('identity', async tx => {
          const [claimed] = await tx.query(`
            UPDATE core.passkey_challenges SET consumed_at = statement_timestamp()
            WHERE challenge_hash = $1 AND purpose = $2 AND origin = $3
              AND user_id IS NOT DISTINCT FROM $4 AND session_id IS NOT DISTINCT FROM $5
              AND consumed_at IS NULL AND expires_at > statement_timestamp()
            RETURNING challenge_hash
          `, [digestOpaqueToken(challenge), scope.purpose, scope.origin, ...session(scope)])
          if (!claimed) throw unavailable()
          await currentSession(tx, scope, mfaRequiredForPlatformAdmins)
          const result = await verify(tx)
          if (!result.verified) {
            rejectedAssertion = unavailable()
            throw rejectedAssertion
          }
          return result.value
        })
      } catch (error) {
        if (scope.purpose === 'mfa' && rejectedAssertion && error === rejectedAssertion) {
          await database.withPlatform('identity', tx => writeIdentityAudit(tx, {
            actorUserId: scope.userId, subject: { type: 'session', id: scope.sessionId },
            action: 'auth.mfa.failed', data: { stage: 'verification', method: 'passkey' },
          }))
        }
        throw error
      }
    },
  }
}
