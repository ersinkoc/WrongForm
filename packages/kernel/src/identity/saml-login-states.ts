import { v } from '@oxog/vld'
import type { DatabasePools } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { oidcAdminDestination, oidcStateTenant } from './oidc-login-states.js'
import { reauthenticationProofSchema } from './own-sessions.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

export const samlProviderIdSchema = v.string().regex(/^sam_[0-9A-HJKMNP-TV-Z]{26}$/u)
const revision = v.string().regex(/^[1-9][0-9]{0,18}$/u).refine(value => BigInt(value) <= 9_223_372_036_854_775_807n)
const requestIdSchema = v.string().regex(/^_wf_[A-Za-z0-9_-]{32}$/u)
const binding = v.strictObject({ tenantId: tenantIdSchema, providerId: samlProviderIdSchema, providerRevision: revision })
const stored = v.strictObject({
  ...binding.shape, requestId: requestIdSchema, returnTo: oidcAdminDestination, reauthentication: reauthenticationProofSchema.exactOptional(),
})
const consumed = v.strictObject({
  requestId: requestIdSchema, startedAt: v.date(), returnTo: oidcAdminDestination, reauthentication: reauthenticationProofSchema.nullable(),
})

export const samlStateTenant = oidcStateTenant

export function newSamlBrowserState(tenantId: string) {
  return { relayState: `${tenantIdSchema.parse(tenantId)}.${createOpaqueToken()}`, browserProof: createOpaqueToken() }
}

type BrowserState = ReturnType<typeof newSamlBrowserState>

function proofDigests(tenantId: string, browser: BrowserState) {
  if (samlStateTenant(browser.relayState) !== tenantId || !opaqueTokenSchema.safeParse(browser.browserProof).success) {
    throw new WfError('auth.invalid_saml_state', 'The organization sign-in request could not be verified')
  }
  return [digestOpaqueToken(browser.relayState), digestOpaqueToken(browser.browserProof)] as const
}

export function createSamlLoginStates(database: Pick<DatabasePools, 'withTenant'>) {
  return {
    async bind(input: v.infer<typeof stored>, browser: BrowserState): Promise<boolean> {
      const { tenantId, providerId, providerRevision, requestId, returnTo, reauthentication } = stored.parse(input)
      const [stateHash, browserHash] = proofDigests(tenantId, browser)
      return database.withTenant(tenantId, async tx => {
        const [row] = await tx.query(`
          INSERT INTO core.saml_login_states (state_hash, browser_hash, tenant_id, provider_id, provider_revision, request_id, return_to, reauthentication, expires_at)
          SELECT $1,$2,p.tenant_id,p.id,p.revision,$6,$7,$8::text::jsonb,statement_timestamp() + INTERVAL '5 minutes'
          FROM core.saml_providers p JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
          WHERE p.tenant_id = $3 AND p.id = $4 AND p.revision = $5::bigint AND p.enabled
          ON CONFLICT (state_hash) DO NOTHING RETURNING state_hash
        `, [stateHash, browserHash, tenantId, providerId, providerRevision, requestId, returnTo, reauthentication ? JSON.stringify(reauthentication) : null])
        return row !== undefined
      })
    },
    async consume(input: v.infer<typeof binding>, browser: BrowserState) {
      const { tenantId, providerId, providerRevision } = binding.parse(input)
      const [stateHash, browserHash] = proofDigests(tenantId, browser)
      return database.withTenant(tenantId, async tx => {
        const [row] = await tx.query(`
          UPDATE core.saml_login_states s SET consumed_at = statement_timestamp()
          WHERE s.state_hash = $1 AND s.browser_hash = $2 AND s.tenant_id = $3 AND s.provider_id = $4 AND s.provider_revision = $5::bigint
            AND s.consumed_at IS NULL AND s.expires_at > statement_timestamp() AND EXISTS (
              SELECT 1 FROM core.saml_providers p JOIN core.tenants t ON t.id = p.tenant_id AND t.status = 'active'
              WHERE p.tenant_id = $3 AND p.id = $4 AND p.revision = $5::bigint AND p.enabled
            )
          RETURNING request_id AS "requestId", created_at AS "startedAt", return_to AS "returnTo", reauthentication
        `, [stateHash, browserHash, tenantId, providerId, providerRevision])
        if (!row) return null
        const { reauthentication, ...result } = consumed.parse(row)
        return { ...result, ...(reauthentication && { reauthentication }) }
      })
    },
  }
}
