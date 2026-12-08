import { v } from '@oxog/vld'

export const scimUrns = {
  user: 'urn:ietf:params:scim:schemas:core:2.0:User',
  group: 'urn:ietf:params:scim:schemas:core:2.0:Group',
  list: 'urn:ietf:params:scim:api:messages:2.0:ListResponse',
  patch: 'urn:ietf:params:scim:api:messages:2.0:PatchOp',
  error: 'urn:ietf:params:scim:api:messages:2.0:Error',
} as const

type ScimType = 'invalidFilter' | 'invalidSyntax' | 'invalidPath' | 'invalidValue' | 'mutability' | 'noTarget'
export class ScimRequestError extends Error {
  constructor(readonly scimType: ScimType, detail: string) {
    super(detail)
  }

  toResponseBody() {
    return { schemas: [scimUrns.error], status: '400', scimType: this.scimType, detail: this.message }
  }
}

function validated<Value>(schema: v.Schema<Value, unknown, unknown>, input: unknown): Value {
  const result = schema.safeParse(input)
  if (!result.success) throw new ScimRequestError('invalidValue', 'The resource contains an invalid value')
  return result.data
}

const username = v.string().trim().toLowerCase().max(254).email()
const display = v.string().trim().min(1).max(200)
const external = v.string().trim().min(1).max(255)
const member = v.object({ value: v.string().regex(/^scu_[0-9A-HJKMNP-TV-Z]{26}$/u) })
const members = v.array(member).max(2_000).refine(items => new Set(items.map(item => item.value)).size === items.length)
const userSchema = v.object({
  schemas: v.tuple([v.literal(scimUrns.user)]),
  userName: username, active: v.boolean().default(true),
  displayName: display.exactOptional(), externalId: external.exactOptional(),
})
const groupSchema = v.object({
  schemas: v.tuple([v.literal(scimUrns.group)]),
  displayName: display, externalId: external.exactOptional(), members: members.default(() => []),
})
const patchSchema = v.strictObject({
  schemas: v.tuple([v.literal(scimUrns.patch)]),
  Operations: v.array(v.strictObject({
    op: v.string().toLowerCase().pipe(v.enum(['add', 'replace', 'remove'])),
    path: v.string().min(1).max(320).exactOptional(), value: v.unknown().exactOptional(),
  })).min(1).max(100),
})
type PatchInput = v.infer<typeof patchSchema>['Operations'][number]

export function parseScimUser(input: unknown) {
  return validated(userSchema, input)
}

export function parseScimGroup(input: unknown) {
  return validated(groupSchema, input)
}

export function scimList<Item>(resources: readonly Item[], totalResults: number, startIndex: number) {
  return { schemas: [scimUrns.list], totalResults, startIndex, itemsPerPage: resources.length, Resources: resources }
}

const listNumber = v.string().regex(/^[+-]?\d{1,15}$/u).transform(Number)
const jsonLiteral = /^([a-z]+)\s+eq\s+("(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-f]{4}))*")$/iu

export function parseScimList(parameters: URLSearchParams, attribute: 'userName' | 'displayName') {
  function one(name: string) {
    const values = parameters.getAll(name)
    if (values.length > 1) throw new ScimRequestError('invalidSyntax', 'A list parameter occurs more than once')
    return values[0]
  }
  const startIndex = Math.max(1, validated(listNumber, one('startIndex') ?? '1'))
  const count = Math.min(200, Math.max(0, validated(listNumber, one('count') ?? '200')))
  const filter = one('filter')
  if (filter === undefined) return { startIndex, count, filter: null }
  const match = filter.length <= 1_600 ? jsonLiteral.exec(filter.trim()) : null
  const literal = match?.[2]
  if (!literal || match?.[1]?.toLowerCase() !== attribute.toLowerCase()) {
    throw new ScimRequestError('invalidFilter', 'Only equality on the supported resource name is available')
  }
  try {
    const value = v.string().max(254).refine(text => [...text].every(char => char.charCodeAt(0) >= 32)).parse(JSON.parse(literal))
    return { startIndex, count, filter: value.toLowerCase() }
  } catch {
    throw new ScimRequestError('invalidFilter', 'The filter value is invalid')
  }
}

type UserChange = { readonly field: 'active'; readonly value: boolean } |
  { readonly field: 'displayName' | 'externalId'; readonly value: string | null }
const userChanges = v.strictObject({
  active: v.boolean().exactOptional(), displayName: display.exactOptional(), externalId: external.exactOptional(),
})

function userChange({ op, path, value }: PatchInput): UserChange[] {
  switch (path?.toLowerCase()) {
    case 'active':
      if (op === 'remove') throw new ScimRequestError('mutability', 'User status must be set to true or false')
      return [{ field: 'active', value: validated(v.boolean(), value) }]
    case 'displayname':
      return [{ field: 'displayName', value: op === 'remove' ? null : validated(display, value) }]
    case 'externalid':
      return [{ field: 'externalId', value: op === 'remove' ? null : validated(external, value) }]
    case undefined: {
      if (op === 'remove') throw new ScimRequestError('noTarget', 'A remove operation requires a path')
      const data = validated(userChanges, value)
      const changes: UserChange[] = []
      if (data.active !== undefined) changes.push({ field: 'active', value: data.active })
      if (data.displayName !== undefined) changes.push({ field: 'displayName', value: data.displayName })
      if (data.externalId !== undefined) changes.push({ field: 'externalId', value: data.externalId })
      if (!changes.length) throw new ScimRequestError('invalidValue', 'Provide at least one user field')
      return changes
    }
    default:
      throw new ScimRequestError('invalidPath', 'The user field is not supported')
  }
}

export function parseScimUserPatch(input: unknown): readonly UserChange[] {
  return validated(patchSchema, input).Operations.flatMap(userChange)
}

type GroupChange = { readonly field: 'displayName'; readonly value: string } |
  { readonly field: 'members'; readonly operation: 'add' | 'replace' | 'remove'; readonly ids: readonly string[] }
const memberIds = (items: readonly v.infer<typeof member>[]) => items.map(item => item.value)
const groupChanges = v.strictObject({ displayName: display.exactOptional(), members: members.exactOptional() })
const memberPath = /^members\[\s*value\s+eq\s+"(scu_[0-9A-HJKMNP-TV-Z]{26})"\s*\]$/iu

function groupChange({ op, path, value }: PatchInput): GroupChange[] {
  switch (path?.toLowerCase()) {
    case 'displayname':
      if (op === 'remove') throw new ScimRequestError('mutability', 'Group display name is required')
      return [{ field: 'displayName', value: validated(display, value) }]
    case 'members':
      if (op === 'remove' && value === undefined) return [{ field: 'members', operation: 'replace', ids: [] }]
      return [{ field: 'members', operation: op, ids: memberIds(validated(members, value)) }]
    case undefined: {
      if (op === 'remove') throw new ScimRequestError('noTarget', 'A remove operation requires a path')
      const data = validated(groupChanges, value)
      const changes: GroupChange[] = []
      if (data.displayName !== undefined) changes.push({ field: 'displayName', value: data.displayName })
      if (data.members !== undefined) changes.push({ field: 'members', operation: op, ids: memberIds(data.members) })
      if (!changes.length) throw new ScimRequestError('invalidValue', 'Provide at least one group field')
      return changes
    }
    default: {
      const id = memberPath.exec(path ?? '')?.[1]
      if (op !== 'remove' || !id || !member.safeParse({ value: id }).success) {
        throw new ScimRequestError('invalidPath', 'The group field is not supported')
      }
      return [{ field: 'members', operation: 'remove', ids: [id] }]
    }
  }
}

export function parseScimGroupPatch(input: unknown): readonly GroupChange[] {
  return validated(patchSchema, input).Operations.flatMap(groupChange)
}
