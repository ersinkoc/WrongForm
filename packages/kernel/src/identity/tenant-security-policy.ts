import { v } from '@oxog/vld'
import { trustedProxySchema } from '../config/schema.js'
import { appendAudit } from '../db/audit.js'
import type { SqlExecutor } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { minimumLocalPasswordLength } from './passwords.js'
import { sessionTtlSchema } from './sessions.js'

const roles = v.array(v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)).min(1).max(200)
  .refine(items => new Set(items).size === items.length, 'Choose each role once.')
const factors = v.array(v.enum(['totp', 'passkey'])).min(1).max(2)
  .refine(items => new Set(items).size === items.length, 'Choose each multi-factor method once.')
export const tenantIpAllowlistSchema = v.array(trustedProxySchema.refine(address => address.includes('/'), 'Use CIDR notation.')).max(128)
  .refine(items => new Set(items).size === items.length, 'Choose each network once.')
const apiKeyAge = v.number().int().positive().max(36_500)
export const tenantApiKeyAgeSchema = apiKeyAge.nullable()
const idleMinutes = v.number().int().positive().max(525_600)
export const tenantSessionIdleSchema = idleMinutes.nullable()
const storedPasswordMinimumSchema = v.number().int().min(1).max(1_024)
export const tenantPasswordMinimumSchema = v.number().int().min(minimumLocalPasswordLength).max(1_024)
export const tenantSecurityPolicySchema = v.strictObject({
  enforceSso: v.boolean(),
  mfa: v.union([v.enum(['optional', 'required']), v.strictObject({ requiredForRoles: roles })]),
  allowedMfaMethods: factors,
  ipAllowlist: tenantIpAllowlistSchema.exactOptional(),
  sessionTtlHours: sessionTtlSchema,
  sessionTtlInherited: v.literal(true).exactOptional(),
  idleTimeoutMinutes: idleMinutes.exactOptional(),
  apiKeyMaxDays: apiKeyAge.exactOptional(),
  passwordPolicy: v.strictObject({ minLength: storedPasswordMinimumSchema, disallowBreached: v.boolean() }),
})
type Policy = v.infer<typeof tenantSecurityPolicySchema>
const revision = v.string().regex(/^[1-9][0-9]{0,18}$/u).refine(value => BigInt(value) <= 9_223_372_036_854_775_807n)
const policyRow = v.strictObject({ revision, policy: v.union([tenantSecurityPolicySchema, v.strictObject({})]) })
const actor = v.strictObject({ tenantId: tenantIdSchema, actorId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u) })

export function defaultTenantSecurityPolicy(platformTtlHours: number): Policy {
  return {
    enforceSso: false, mfa: 'optional', allowedMfaMethods: ['totp', 'passkey'],
    sessionTtlHours: sessionTtlSchema.parse(platformTtlHours),
    passwordPolicy: { minLength: minimumLocalPasswordLength, disallowBreached: false },
  }
}

/** New organizations ask their owners and administrators for a second factor. They can change this policy later. */
export function initialTenantSecurityPolicy(platformTtlHours: number): Policy {
  return { ...defaultTenantSecurityPolicy(platformTtlHours), sessionTtlInherited: true, mfa: { requiredForRoles: ['owner', 'admin'] } }
}

function effectivePolicy(row: unknown, platformTtlHours: number) {
  const parsed = policyRow.parse(row)
  const platformTtl = sessionTtlSchema.parse(platformTtlHours)
  const current = parsed.policy
  const policy = 'sessionTtlHours' in current
    ? {
      ...current,
      sessionTtlHours: current.sessionTtlInherited ? platformTtl : Math.min(current.sessionTtlHours, platformTtl),
      passwordPolicy: {
        ...current.passwordPolicy,
        minLength: Math.max(minimumLocalPasswordLength, current.passwordPolicy.minLength),
      },
    }
    : defaultTenantSecurityPolicy(platformTtl)
  return { revision: parsed.revision, policy }
}

const policyColumns = 'security_policy AS policy, revision::text'
export async function readTenantSecurityPolicy(tx: SqlExecutor, tenantId: string, platformTtlHours: number) {
  const [stored] = await tx.query(`SELECT ${policyColumns} FROM core.tenants WHERE id = $1 AND status = 'active'`,
    [tenantIdSchema.parse(tenantId)])
  return stored ? effectivePolicy(stored, platformTtlHours) : null
}

export async function writeTenantSecurityPolicy(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  input: Policy, platformTtlHours: number) {
  const policy = tenantSecurityPolicySchema.parse(input)
  if (policy.sessionTtlHours > sessionTtlSchema.parse(platformTtlHours)) {
    throw new WfError('validation.tenant_policy_ttl', 'The organization session duration exceeds the installation limit')
  }
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, () => policy)
}

export function writeTenantSessionTtl(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  hours: number | null, platformTtlHours: number) {
  const installation = sessionTtlSchema.parse(platformTtlHours)
  const requested = sessionTtlSchema.nullable().parse(hours)
  if (requested !== null && requested > installation) {
    throw new WfError('validation.tenant_policy_ttl', 'The organization session duration exceeds the installation limit')
  }
  return updatePolicy(tx, scope, expectedRevision, installation, current => {
    const policy = { ...('sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(installation)) }
    if (requested === null || requested === installation) {
      return { ...policy, sessionTtlHours: installation, sessionTtlInherited: true }
    }
    delete policy.sessionTtlInherited
    return { ...policy, sessionTtlHours: requested }
  })
}

export function writeTenantSessionIdle(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  minutes: number | null, platformTtlHours: number) {
  const idle = tenantSessionIdleSchema.parse(minutes)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => {
    const policy = { ...('sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)) }
    if (idle === null) delete policy.idleTimeoutMinutes
    else policy.idleTimeoutMinutes = idle
    return policy
  })
}

export function writeTenantNetworkPolicy(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  ranges: readonly string[], platformTtlHours: number) {
  const ipAllowlist = tenantIpAllowlistSchema.parse(ranges)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => ({
    ...('sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)), ipAllowlist,
  }))
}

export function writeTenantPasswordMinimum(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  minLength: number, platformTtlHours: number, clearLegacyBreachRequirement = false) {
  const minimum = tenantPasswordMinimumSchema.parse(minLength)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => {
    const policy = 'sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)
    return { ...policy, passwordPolicy: { minLength: minimum, disallowBreached: !clearLegacyBreachRequirement && policy.passwordPolicy.disallowBreached } }
  })
}

export function writeTenantApiKeyAge(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  days: number | null, platformTtlHours: number) {
  const maxDays = tenantApiKeyAgeSchema.parse(days)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => {
    const policy = 'sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)
    if (maxDays !== null) return { ...policy, apiKeyMaxDays: maxDays }
    const { apiKeyMaxDays, ...otherSettings } = policy
    return apiKeyMaxDays === undefined ? policy : otherSettings
  })
}

export function writeTenantMfaPolicy(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  requirement: Policy['mfa'], methods: Policy['allowedMfaMethods'], platformTtlHours: number) {
  const mfa = tenantSecurityPolicySchema.shape.mfa.parse(requirement)
  const allowedMfaMethods = factors.parse(methods)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => ({
    ...('sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)), mfa, allowedMfaMethods,
  }))
}

export function writeTenantSsoRequirement(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  input: boolean, platformTtlHours: number) {
  const enforceSso = tenantSecurityPolicySchema.shape.enforceSso.parse(input)
  return updatePolicy(tx, scope, expectedRevision, platformTtlHours, current => ({
    ...('sessionTtlHours' in current ? current : defaultTenantSecurityPolicy(platformTtlHours)), enforceSso,
  }))
}

async function updatePolicy(tx: SqlExecutor, scope: v.infer<typeof actor>, expectedRevision: string,
  platformTtlHours: number, change: (current: v.infer<typeof policyRow>['policy']) => Policy) {
  const { tenantId, actorId } = actor.parse(scope)
  const expected = revision.parse(expectedRevision)
  const [current] = await tx.query(`SELECT ${policyColumns} FROM core.tenants WHERE id = $1 AND status = 'active' FOR NO KEY UPDATE`, [tenantId])
  if (!current) throw new WfError('tenant.not_found', 'The tenant was not found')
  if (current.revision !== expected) throw new WfError('conflict.stale', 'The organization settings changed')
  const policy = change(policyRow.parse(current).policy)
  const [updated] = await tx.query(`
    UPDATE core.tenants SET security_policy = $2::jsonb, updated_at = clock_timestamp()
    WHERE id = $1 AND security_policy IS DISTINCT FROM $2::jsonb RETURNING ${policyColumns}
  `, [tenantId, policy])
  if (updated) {
    if (policy.apiKeyMaxDays !== undefined) {
      await tx.query(`
        UPDATE core.api_keys SET expires_at = created_at + $2::integer * interval '24 hours'
        WHERE tenant_id = $1 AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > created_at + $2::integer * interval '24 hours')
      `, [tenantId, policy.apiKeyMaxDays])
    }
    await appendAudit(tx, {
      tenantId, actor: { type: 'user', id: actorId }, action: 'tenant.security_policy_updated', subject: { type: 'tenant', id: tenantId }, data: {},
    })
  }
  return effectivePolicy(updated ?? current, platformTtlHours)
}
