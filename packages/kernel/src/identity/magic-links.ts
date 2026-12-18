import { v } from '@oxog/vld'
import type { MagicLinkDestination, MagicLinkIdentity } from '@wrongform/plugin-sdk'
import { resolveInstallationPublicUrl } from '../config/installation-public-url.js'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import { oidcAdminDestination } from './oidc-login-states.js'
import { passwordCredentialsSchema } from './passwords.js'
import { createOpaqueToken, digestOpaqueToken } from './session-tokens.js'
import type { IdentitySessions } from './sessions.js'

export function magicLinkReturnPath(value: string | undefined, destination: MagicLinkDestination = 'organization') {
  if (!value || value.length > 2048 || !oidcAdminDestination.safeParse(value.split('#', 1)[0]).success) return
  const parsed = new URL(value, 'https://wrongform.invalid')
  const path = parsed.pathname.replace(/\/$/u, '')
  if (['/admin/login', '/admin/setup', '/admin/invitations/accept'].includes(path)) return
  const isPlatform = path === '/admin/platform' || path.startsWith('/admin/platform/')
  if (isPlatform !== (destination === 'platform')) return
  const normalized = parsed.pathname + parsed.search + parsed.hash
  if (normalized.length <= 2048) return normalized
}

export const magicLinkRequestSchema = v.strictObject({
  email: passwordCredentialsSchema.shape.email, destination: v.enum(['organization', 'platform']).exactOptional(),
})
export const magicLinkContinuationRequestSchema = magicLinkRequestSchema.extend({
  returnTo: v.string().min(1).max(2048).exactOptional(),
}).refine(input => input.returnTo === undefined || magicLinkReturnPath(input.returnTo, input.destination) !== undefined,
  'Expected a return path inside the selected administration area.')
const delivery = v.strictObject({ email: v.string(), locale: v.string() })

export function createIdentityMagicLinks(db: Pick<DatabasePools, 'withPlatform'>,
  sessions: Pick<IdentitySessions, 'redeemMagicLink'>, { publicUrl }: { readonly publicUrl: string }): MagicLinkIdentity {
  const base = URL.parse(publicUrl)
  if (!base || !['https:', 'http:'].includes(base.protocol) || base.username || base.password) {
    throw new WfError('validation.magic_link_config', 'Invalid public URL for identity links')
  }
  return {
    async issue(address, destination, returnTo) {
      const checked = magicLinkContinuationRequestSchema.safeParse({
        email: address, ...(destination !== undefined && { destination }), ...(returnTo !== undefined && { returnTo }),
      })
      if (!checked.success) return null
      const path = magicLinkReturnPath(checked.data.returnTo, checked.data.destination) ?? null
      const token = createOpaqueToken()
      return db.withPlatform('identity', async sql => {
        const [row] = await sql.query(`
          WITH account AS MATERIALIZED (
            SELECT id, email::text, locale FROM core.users WHERE email OPERATOR(core.=) $1::core.citext AND status = 'active'
          ), issued AS (
            INSERT INTO core.magic_login_tokens (token_hash, user_id, expires_at, platform_destination, return_to)
            SELECT $2, id, statement_timestamp() + interval '10 minutes', $3, $4 FROM account RETURNING user_id
          )
          SELECT account.email, account.locale FROM account JOIN issued ON issued.user_id = account.id
        `, [checked.data.email, digestOpaqueToken(token), checked.data.destination === 'platform', path])
        if (!row) return null
        const { email, locale } = delivery.parse(row)
        const origin = await resolveInstallationPublicUrl(sql, base)
        return { recipient: email, locale, url: new URL(`/api/v1/auth/magic-link/review#${token}`, origin).href }
      })
    },
    redeem(token, origin) { return sessions.redeemMagicLink(token, origin) },
  }
}
