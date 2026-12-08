import { v } from '@oxog/vld'
import { activeFederatedSessionScope, unscopedLoginMethod } from './federated-session-scope.js'

export const accountSessionId = v.string().regex(/^ses_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const ownSessionsPageInput = v.strictObject({
  limit: v.number().int().min(1).max(200), after: accountSessionId.nullable(),
})
export const ownSessionRow = v.strictObject({
  id: accountSessionId, current: v.boolean(),
  method: v.enum(['password', 'magic-link', 'passkey', 'oidc', 'saml']).nullable(),
  ip: v.string().nullable(), userAgent: v.string().max(512).nullable(), createdAt: v.date(), expiresAt: v.date(),
})

// Target alias s. Account scope is checked even when an ID comes from a link or cursor.
export const ownSessionScope = `s.user_id = $1 AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
  AND (${unscopedLoginMethod} OR ${activeFederatedSessionScope})
  AND EXISTS (
    SELECT 1 FROM core.sessions source WHERE source.id = $2 AND source.user_id = s.user_id AND (
      COALESCE(source.primary_method, '') NOT IN ('oidc','saml') OR
      (source.primary_method = s.primary_method AND source.active_tenant_id = s.active_tenant_id
        AND source.oidc_provider_id IS NOT DISTINCT FROM s.oidc_provider_id
        AND source.oidc_provider_revision IS NOT DISTINCT FROM s.oidc_provider_revision
        AND source.saml_provider_id IS NOT DISTINCT FROM s.saml_provider_id
        AND source.saml_provider_revision IS NOT DISTINCT FROM s.saml_provider_revision)
    )
  )`
