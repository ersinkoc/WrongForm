import { v } from '@oxog/vld'
import type { MagicLinkIdentity } from '@wrongform/plugin-sdk'
import { resolveInstallationPublicUrl } from '../config/installation-public-url.js'
import type { DatabasePools } from '../db/pools.js'
import { WfError } from '../errors.js'
import { passwordCredentialsSchema } from './passwords.js'
import { createOpaqueToken, digestOpaqueToken } from './session-tokens.js'
import type { IdentitySessions } from './sessions.js'

export const magicLinkRequestSchema = v.strictObject({
  email: passwordCredentialsSchema.shape.email, destination: v.enum(['organization', 'platform']).exactOptional(),
})
const delivery = v.strictObject({ email: v.string(), locale: v.string() })

export function createIdentityMagicLinks(db: Pick<DatabasePools, 'withPlatform'>,
  sessions: Pick<IdentitySessions, 'redeemMagicLink'>, { publicUrl }: { readonly publicUrl: string }): MagicLinkIdentity {
  const base = URL.parse(publicUrl)
  if (!base || !['https:', 'http:'].includes(base.protocol) || base.username || base.password) {
    throw new WfError('validation.magic_link_config', 'Invalid public URL for identity links')
  }
  return {
    async issue(address, destination) {
      const checked = magicLinkRequestSchema.safeParse({ email: address, ...(destination && { destination }) })
      if (!checked.success) return null
      const token = createOpaqueToken()
      return db.withPlatform('identity', async sql => {
        const [row] = await sql.query(`
          WITH account AS MATERIALIZED (
            SELECT id, email::text, locale FROM core.users WHERE email OPERATOR(core.=) $1::core.citext AND status = 'active'
          ), issued AS (
            INSERT INTO core.magic_login_tokens (token_hash, user_id, expires_at, platform_destination)
            SELECT $2, id, statement_timestamp() + interval '10 minutes', $3 FROM account RETURNING user_id
          )
          SELECT account.email, account.locale FROM account JOIN issued ON issued.user_id = account.id
        `, [checked.data.email, digestOpaqueToken(token), checked.data.destination === 'platform'])
        if (!row) return null
        const { email, locale } = delivery.parse(row)
        const origin = await resolveInstallationPublicUrl(sql, base)
        return { recipient: email, locale, url: new URL(`/api/v1/auth/magic-link/review#${token}`, origin).href }
      })
    },
    redeem(token, origin) { return sessions.redeemMagicLink(token, origin) },
  }
}
