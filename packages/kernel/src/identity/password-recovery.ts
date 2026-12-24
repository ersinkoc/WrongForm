import { v } from '@oxog/vld'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { WfError } from '../errors.js'
import { writeIdentityAudit } from './audit.js'
import { revokeAccountSessions } from './own-sessions.js'
import { recoveryMfaSatisfied } from './password-recovery-mfa.js'
import type { RecoveryFactor } from './password-recovery-mfa.js'
import { changePasswordSchema, passwordCredentialsSchema, writeLocalPassword } from './passwords.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const originSchema = v.string().max(2048).refine(value => {
  const url = URL.parse(value)
  return url !== null && value === url.origin && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost'))
}, 'Expected the installation origin.')
const binding = {
  origin: originSchema, browserToken: opaqueTokenSchema, method: v.enum(['email', 'passkey']),
}
const startSchema = v.strictObject({ ...binding, email: passwordCredentialsSchema.shape.email })
const completionSchema = v.strictObject({
  ...binding, challenge: opaqueTokenSchema, newPassword: changePasswordSchema.shape.newPassword,
})
const accountSchema = v.strictObject({ userId: v.string(), email: v.string(), locale: v.string(), isPlatformAdmin: v.boolean() })
const issuedAccountSchema = accountSchema.extend({ createdAt: v.date() })
type Account = v.infer<typeof accountSchema>
type IssuedAccount = v.infer<typeof issuedAccountSchema>
type Start = v.infer<typeof startSchema>
type Completion = v.infer<typeof completionSchema>
type RecoveryMethod = Completion['method']

interface RecoveryScope {
  readonly method: RecoveryMethod
  readonly origin: string
  readonly challenge: string
}

interface RecoveryOptions<Factors> {
  readonly origin: string
  readonly mfaRequiredForPlatformAdmins?: boolean
  readonly availableFactors: (tx: SqlExecutor, account: Account, scope: RecoveryScope) => Promise<readonly RecoveryFactor[] | null>
  // Null indicates a failed primary assertion or invalid additional proof.
  readonly verifyFactors: (tx: SqlExecutor, account: IssuedAccount, factors: Factors, scope: RecoveryScope) => Promise<readonly RecoveryFactor[] | null>
}

const accountColumns = `u.id AS "userId", u.email::text AS email, u.locale, u.is_platform_admin AS "isPlatformAdmin"`
const accountFingerprint = `sha256(convert_to(jsonb_build_array(u.email::text, u.password_hash)::text, 'UTF8'))`
const currentAccount = `u.status = 'active' AND u.password_hash IS NOT NULL`
const liveChallenge = `c.challenge_hash = $1 AND c.browser_hash = $2 AND c.origin = $3 AND c.method = $4
  AND c.consumed_at IS NULL AND c.expires_at > statement_timestamp() AND c.account_hash = ${accountFingerprint}`

function invalidRecovery(): never {
  throw new WfError('auth.invalid_credentials', 'The password recovery could not be verified')
}

export function createPasswordRecovery<Factors>(database: Pick<DatabasePools, 'withPlatform'>, options: RecoveryOptions<Factors>) {
  const origin = originSchema.parse(options.origin)
  const { mfaRequiredForPlatformAdmins = true } = options
  return {
    // The email challenge is delivery-only. HTTP responses can expose the passkey challenge.
    async begin(input: Start): Promise<{ challenge: string; recipient: Pick<Account, 'email' | 'locale'> | null }> {
      const { email, browserToken, method, origin: requestOrigin } = startSchema.parse(input)
      if (requestOrigin !== origin) invalidRecovery()
      const challenge = createOpaqueToken()
      const recipient = await database.withPlatform('identity', async tx => {
        const [row] = await tx.query(`SELECT ${accountColumns} FROM core.users u
          WHERE u.email OPERATOR(core.=) $1::core.citext AND ${currentAccount}`, [email])
        if (!row) return null
        const account = accountSchema.parse(row)
        const factors = await options.availableFactors(tx, account, { method, origin, challenge })
        if (!factors || !await recoveryMfaSatisfied(tx, account.userId, method, factors, mfaRequiredForPlatformAdmins)) return null
        const [issued] = await tx.query(`
          INSERT INTO core.password_recovery_challenges (challenge_hash, browser_hash, account_hash, user_id, origin, method, expires_at)
          SELECT $2, $3, ${accountFingerprint}, u.id, $4, $5, statement_timestamp() + INTERVAL '5 minutes'
          FROM core.users u WHERE u.id = $1 AND u.email::text = $6 AND ${currentAccount}
          RETURNING user_id
        `, [account.userId, digestOpaqueToken(challenge), digestOpaqueToken(browserToken), origin, method, account.email])
        return issued && method === 'email' ? { email: account.email, locale: account.locale } : null
      })
      return { challenge, recipient }
    },
    async complete({ factors, ...input }: Completion & { readonly factors: Factors }): Promise<void> {
      const parsed = completionSchema.safeParse(input)
      if (!parsed.success || parsed.data.origin !== origin) invalidRecovery()
      const { browserToken, challenge, method, newPassword } = parsed.data
      const keys = [digestOpaqueToken(challenge), digestOpaqueToken(browserToken), origin, method]
      await database.withPlatform('identity', async tx => {
        const [row] = await tx.query(`SELECT ${accountColumns}, c.created_at AS "createdAt"
          FROM core.password_recovery_challenges c JOIN core.users u ON c.user_id = u.id
          WHERE ${liveChallenge} AND ${currentAccount} FOR UPDATE OF u`, keys)
        if (!row) invalidRecovery()
        const account = issuedAccountSchema.parse(row)
        const verified = await options.verifyFactors(tx, account, factors, { method, origin, challenge })
        if (!verified || !await recoveryMfaSatisfied(tx, account.userId, method, verified, mfaRequiredForPlatformAdmins)) invalidRecovery()
        const [claimed] = await tx.query(`UPDATE core.password_recovery_challenges c SET consumed_at = statement_timestamp()
          FROM core.users u WHERE u.id = c.user_id AND u.id = $5 AND ${liveChallenge} AND ${currentAccount}
          RETURNING c.user_id`, [...keys, account.userId])
        if (!claimed) invalidRecovery()
        const { userId } = account
        await writeLocalPassword(tx, { userId, password: newPassword, email: account.email, replaces: 'existing' })
        const subject = { type: 'user', id: userId } as const
        const count = await revokeAccountSessions(tx, userId, null)
        await writeIdentityAudit(tx, { actorUserId: userId, subject, action: 'auth.password.recovered', data: { method } })
        if (count > 0) {
          await writeIdentityAudit(tx, { actorUserId: userId, subject, action: 'auth.sessions.revoked', data: { reason: 'password-recovery', count } })
        }
      })
    },
  }
}
