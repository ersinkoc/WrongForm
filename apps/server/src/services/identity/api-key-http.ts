import { v } from '@oxog/vld'
import { readApiKeyToken, WfError } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import type { HttpRequest } from '../../http/route.js'
import type { HttpIdentity } from '../../http/security.js'
import { createSessionAuthenticator } from './session-http.js'
import type { SessionAuthenticatorOptions } from './session-http.js'

const candidateSchema = v.strictObject({ id: v.string(), created_by: v.string() })
const authoritySchema = v.strictObject({ scopes: v.array(v.string()), permissions: v.array(v.string()) })

async function authenticateApiKey(database: DatabasePools, raw: string): Promise<HttpIdentity | null> {
  const token = readApiKeyToken(raw)
  if (!token) return null
  const { tenantId, digest } = token
  const candidate = await database.withTenant(tenantId, async sql => {
    const [row] = await sql.query(`
      SELECT id, created_by FROM core.api_keys WHERE tenant_id = $1 AND token_hash = $2 AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > statement_timestamp())
    `, [tenantId, digest])
    return row ? candidateSchema.parse(row) : null
  })
  if (!candidate) return null
  const { id, created_by: owner } = candidate
  const ownerIsActive = await database.withPlatform('identity', async sql => {
    const [user] = await sql.query("SELECT id FROM core.users WHERE id = $1 AND status = 'active'", [owner])
    return user !== undefined
  })
  if (!ownerIsActive) return null

  return database.withTenant(tenantId, async sql => {
    // Tenant management takes the same tenant lock before updating key or membership rows.
    const [tenant] = await sql.query(`
      SELECT status, security_policy->>'apiKeyMaxDays' AS "maxDays" FROM core.tenants WHERE id = $1 FOR SHARE
    `, [tenantId])
    if (!tenant || tenant.status === 'deleted') return null
    const [key] = await sql.query(`
      SELECT id FROM core.api_keys WHERE tenant_id = $1 AND id = $2 AND token_hash = $3
        AND created_by = $4 AND revoked_at IS NULL FOR UPDATE
    `, [tenantId, id, digest, owner])
    if (!key) return null
    const [row] = await sql.query(`
      SELECT k.scopes, r.permissions
      FROM core.api_keys k JOIN core.memberships m ON m.tenant_id = k.tenant_id AND m.user_id = k.created_by
      JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
      WHERE k.tenant_id = $1 AND k.id = $2 AND m.status = 'active' AND r.archived_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at > clock_timestamp())
      FOR SHARE OF m, r
    `, [tenantId, id])
    if (!row) return null
    if (tenant.status === 'suspended') throw new WfError('tenant.suspended', 'The tenant is suspended')
    if (tenant.status !== 'active') return null
    const authority = authoritySchema.parse(row)
    const [used] = await sql.query(`
      UPDATE core.api_keys SET last_used_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2
        AND (expires_at IS NULL OR expires_at > clock_timestamp())
        AND ($3::integer IS NULL OR created_at + $3::integer * interval '24 hours' > clock_timestamp()) RETURNING id
    `, [tenantId, id, typeof tenant.maxDays === 'string' ? tenant.maxDays : null])
    if (!used) return null
    const allowed = new Set(authority.permissions)
    return { kind: 'apiKey', id, tenantId, permissions: {
      tenant: new Set(authority.scopes.filter(scope => allowed.has(scope))), workspaces: new Map(),
    } }
  })
}

export function createTenantAuthenticator({ database, ...sessionOptions }: SessionAuthenticatorOptions & { readonly database: DatabasePools }) {
  const authenticateSession = createSessionAuthenticator(sessionOptions)
  return async (input: HttpRequest): Promise<HttpIdentity | null> => {
    const header = input.request.headers.get('authorization')
    if (header === null) return authenticateSession(input)
    const bearer = /^Bearer ([^\s,]+)$/iu.exec(header)?.[1]
    const identity = bearer ? await authenticateApiKey(database, bearer) : null
    if (!identity) throw new WfError('auth.unauthenticated', 'Authentication is required')
    return identity
  }
}
