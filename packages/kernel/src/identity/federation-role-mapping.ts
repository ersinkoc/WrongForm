import { v } from '@oxog/vld'
import { permissionCatalog } from '../permissions/authorization.js'
import type { Permission } from '../permissions/authorization.js'

const roleKey = v.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/u)
const claimValue = v.string().min(1)
const groupValues = v.array(claimValue)
const grant = v.strictObject({
  workspaceId: v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u),
  permissions: v.array(v.enum(permissionCatalog)).refine(values => new Set(values).size === values.length, 'Choose distinct permissions.'),
})
const workspaceGrants = v.array(grant)
  .refine(values => new Set(values.map(value => value.workspaceId)).size === values.length, 'Choose each workspace once.')
const rule = v.strictObject({ equals: claimValue, roleKey, workspaceGrants: workspaceGrants.exactOptional() })

export const federatedRoleMappingSchema = v.strictObject({
  source: v.enum(['claim', 'group']),
  attribute: v.string().min(1),
  rules: v.array(rule).refine(values => new Set(values.map(value => value.equals)).size === values.length, 'Choose distinct matching values.'),
  defaultRoleKey: roleKey.exactOptional(),
  syncOnLogin: v.boolean(),
})

export type FederatedRoleMapping = v.infer<typeof federatedRoleMappingSchema>

interface MappedFederatedRole {
  readonly roleKey: string
  readonly workspaceGrants: readonly { readonly workspaceId: string; readonly permissions: readonly Permission[] }[]
}

export function resolveFederatedRoleMapping(mapping: FederatedRoleMapping, claims: Readonly<Record<string, unknown>>): MappedFederatedRole | null {
  const { attribute, source, rules, defaultRoleKey } = mapping
  const value = Object.hasOwn(claims, attribute) ? claims[attribute] : undefined
  const fallback = defaultRoleKey === undefined ? null : { roleKey: defaultRoleKey, workspaceGrants: [] }
  if (value === undefined) return fallback
  const matches = (source === 'group' ? groupValues : claimValue).safeParse(value)
  if (!matches.success) return null
  const available = new Set(typeof matches.data === 'string' ? [matches.data] : matches.data)
  const selected = rules.find(candidate => available.has(candidate.equals))
  return selected ? { roleKey: selected.roleKey, workspaceGrants: selected.workspaceGrants ?? [] } : fallback
}
