import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import type { DatabasePools } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import type { SecretKeyRing } from '../security/secrets.js'
import { reauthenticationProofSchema } from './own-sessions.js'
import { createOpaqueToken, digestOpaqueToken, opaqueTokenSchema } from './session-tokens.js'

const stateSchema = v.string().regex(/^(tnt_[0-9A-HJKMNP-TV-Z]{26})\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u)
const bindingSchema = v.strictObject({
  tenantId: tenantIdSchema,
  providerId: v.string().regex(/^oid_[0-9A-HJKMNP-TV-Z]{26}$/u),
  providerRevision: v.string().regex(/^[1-9][0-9]{0,18}$/u).refine(value => BigInt(value) <= 9_223_372_036_854_775_807n, 'Expected a provider revision.'),
})
const redirectBase = 'https://wrongform.invalid'
export const oidcAdminDestination = v.string().max(2048).refine(value => {
  const parsed = URL.parse(value, redirectBase)
  return /^\/admin(?:[/?]|$)/u.test(value) && !value.includes('\\') && parsed?.origin === redirectBase && parsed.hash === '' &&
    (parsed.pathname === '/admin' || parsed.pathname.startsWith('/admin/'))
}, 'Expected a destination inside the administration interface.')
const startSchema = v.strictObject({
  ...bindingSchema.shape, returnTo: oidcAdminDestination, reauthentication: reauthenticationProofSchema.exactOptional(),
})
const consumed = v.strictObject({
  nonce: opaqueTokenSchema, verifier: v.instanceof(Uint8Array), keyVersion: v.number().int().positive(), returnTo: oidcAdminDestination,
  startedAt: v.date(), reauthentication: reauthenticationProofSchema.nullable(),
})
type Binding = v.infer<typeof bindingSchema>

function invalidState() {
  return new WfError('auth.invalid_oidc_state', 'The sign-in request could not be verified')
}

function verifierAddress(binding: Binding, stateHash: string) {
  return {
    tenantId: binding.tenantId, owner: 'auth-oidc',
    name: ['login', binding.providerId, binding.providerRevision, stateHash].join(':'),
  } as const
}

export function oidcStateTenant(value: string): string | null {
  return stateSchema.safeParse(value).success ? value.split('.', 1)[0] ?? null : null
}

export function createOidcLoginStates(database: Pick<DatabasePools, 'withTenant'>, keys: Pick<SecretKeyRing, 'encrypt' | 'decrypt'>) {
  return {
    async issue(input: v.infer<typeof startSchema>) {
      const { returnTo, reauthentication, ...binding } = startSchema.parse(input)
      const state = binding.tenantId + '.' + createOpaqueToken()
      const browserProof = createOpaqueToken()
      const nonce = createOpaqueToken()
      const verifier = createOpaqueToken()
      const stateHash = digestOpaqueToken(state)
      const sealed = keys.encrypt(verifierAddress(binding, stateHash), verifier)
      await database.withTenant(binding.tenantId, async tx => {
        const [row] = await tx.query(`
          INSERT INTO core.oidc_login_states (state_hash, tenant_id, provider_id, provider_revision, browser_hash, nonce, verifier, key_version,
            return_to, reauthentication, expires_at)
          SELECT $1,id,$3,$4::bigint,$5,$6,$7::bytea,$8,$9,$10::text::jsonb,statement_timestamp() + INTERVAL '5 minutes'
          FROM core.tenants WHERE id = $2 AND status = 'active' RETURNING state_hash
        `, [stateHash, binding.tenantId, binding.providerId, binding.providerRevision, digestOpaqueToken(browserProof), nonce,
          sealed.ciphertext, sealed.keyVersion, returnTo, reauthentication ? JSON.stringify(reauthentication) : null])
        if (!row) throw invalidState()
      })
      return { state, browserProof, nonce, codeChallenge: createHash('sha256').update(verifier).digest('base64url') }
    },
    async consume(input: Binding, state: string, browserProof: string) {
      const binding = bindingSchema.parse(input)
      if (oidcStateTenant(state) !== binding.tenantId || !opaqueTokenSchema.safeParse(browserProof).success) throw invalidState()
      const hash = digestOpaqueToken(state)
      return database.withTenant(binding.tenantId, async tx => {
        const [locked] = await tx.query(`
          SELECT state_hash FROM core.oidc_login_states
          WHERE state_hash = $1 AND tenant_id = $2 AND provider_id = $3 AND provider_revision = $4::bigint
            AND browser_hash = $5 AND consumed_at IS NULL
          FOR UPDATE
        `, [hash, binding.tenantId, binding.providerId, binding.providerRevision, digestOpaqueToken(browserProof)])
        if (!locked) throw invalidState()
        const [stateRow] = await tx.query(`
          UPDATE core.oidc_login_states SET consumed_at = statement_timestamp()
          WHERE state_hash = $1 AND tenant_id = $2 AND expires_at > statement_timestamp() AND consumed_at IS NULL
            AND EXISTS (SELECT 1 FROM core.tenants WHERE id = $2 AND status = 'active')
          RETURNING nonce, verifier, key_version AS "keyVersion", return_to AS "returnTo", created_at AS "startedAt", reauthentication
        `, [hash, binding.tenantId])
        if (!stateRow) throw invalidState()
        const { nonce, verifier, keyVersion, returnTo, reauthentication, startedAt } = consumed.parse(stateRow)
        const codeVerifier = opaqueTokenSchema.parse(keys.decrypt(verifierAddress(binding, hash), verifier, keyVersion))
        return { nonce, codeVerifier, returnTo,
          ...(reauthentication && { reauthentication: { proof: reauthentication, startedAt } }) }
      })
    },
  }
}
