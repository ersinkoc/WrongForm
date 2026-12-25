import { v } from '@oxog/vld'
import { DATA_KEY_PATTERN } from './validators.js'

const maxDepth = 8
const maxConditions = 128
const maxOperands = 200
const builtInField = v.enum([
  'number', 'status', 'createdAt', 'updatedAt', 'assignee', 'tags', 'respondentEmail', 'version',
  'meta.locale', 'meta.country', 'meta.device', 'meta.source', 'meta.timeLimit',
])

type ValueField = `values.${string}`
const valueField = v.string().regex(
  new RegExp(String.raw`^values\.${DATA_KEY_PATTERN.source.slice(1, -1)}(?:\.\$count)?$`),
) as v.Schema<ValueField, unknown, unknown>

export const queryFieldSchema: v.Schema<v.infer<typeof builtInField> | ValueField, unknown, unknown> =
  v.union([builtInField, valueField])
export type QueryField = v.infer<typeof queryFieldSchema>

const text = v.string().max(4_096)
const ordered = v.union([text, v.number()])
const scalar = v.union([ordered, v.boolean(), v.null()])
const field = queryFieldSchema
type JsonOperand = string | number | boolean | null | JsonOperand[] | { [key: string]: JsonOperand }
const json = v.json<JsonOperand>()
// JSON is unconstrained in JSON Schema, whose input domain already excludes non-JSON values.
const comparableJson = v.unknown()
  .refine(value => json.safeParse(value).success, 'Expected a JSON value.') as v.Schema<JsonOperand, unknown, unknown>
const equality = v.enum(['eq', 'neq'])
const comparison = v.enum(['lt', 'lte', 'gt', 'gte'])
const matching = v.enum(['contains', 'startsWith'])
const emptiness = v.enum(['isEmpty', 'isNotEmpty'])

type Leaf = { readonly field: QueryField } & (
  | { readonly op: v.infer<typeof equality>; readonly value: JsonOperand }
  | { readonly op: v.infer<typeof comparison>; readonly value: string | number }
  | { readonly op: v.infer<typeof matching>; readonly value: string }
  | { readonly op: 'in'; readonly value: (string | number | boolean | null)[] }
  | { readonly op: 'between'; readonly value: [string | number, string | number] }
  | { readonly op: v.infer<typeof emptiness> }
)

type Condition =
  | Leaf
  | { readonly and: Condition[] }
  | { readonly or: Condition[] }
  | { readonly not: Condition }

function withinConditionBudget(input: unknown): boolean {
  const remaining = [{ value: input, depth: 0 }]
  let count = 0
  for (;;) {
    const current = remaining.pop()
    if (!current) return true
    const { value, depth } = current
    if (++count > maxConditions || depth > maxDepth) return false
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    if ('and' in value || 'or' in value) {
      const members = 'and' in value ? value.and : value.or
      if (Object.keys(value).length !== 1 || !Array.isArray(members)
        || count + remaining.length + members.length > maxConditions) return false
      for (const member of members) remaining.push({ value: member, depth: depth + 1 })
    } else if ('not' in value) {
      if (Object.keys(value).length !== 1) return false
      remaining.push({ value: value.not, depth: depth + 1 })
    }
  }
}

export function createConditionSchema(field: v.Schema<QueryField, unknown, unknown>): v.Schema<Condition, unknown, unknown> {
  const leaf: v.Schema<Leaf, unknown, unknown> = v.union([
    v.strictObject({ field, op: equality, value: comparableJson }),
    v.strictObject({ field, op: comparison, value: ordered }),
    v.strictObject({ field, op: matching, value: text }),
    v.strictObject({ field, op: v.literal('in'), value: v.array(scalar).min(1).max(maxOperands) }),
    v.strictObject({ field, op: v.literal('between'), value: v.tuple([ordered, ordered]) }),
    v.strictObject({ field, op: emptiness }),
  ])
  const child = v.lazy((): v.Schema<Condition, unknown, unknown> => nestedCondition)
  const children = v.array(child).min(1).max(maxConditions)
  const nestedCondition: v.Schema<Condition, unknown, unknown> = v.union([
    leaf,
    v.strictObject({ and: children }),
    v.strictObject({ or: children }),
    v.strictObject({ not: child }),
  ])
  return v.unknown().refine(withinConditionBudget, 'Expected at most 128 conditions and eight levels of nesting.').pipe(child)
}

export const conditionSchema = createConditionSchema(field)
export type Cond = v.infer<typeof conditionSchema>

const sort: v.Schema<{ field: QueryField; dir: 'asc' | 'desc' }[], unknown, unknown> = v.array(v.strictObject({ field, dir: v.enum(['asc', 'desc']) })).max(8)
  .refine(items => new Set(items.map(item => item.field)).size === items.length, 'Expected distinct sort fields.')
const columns: v.Schema<QueryField[], unknown, unknown> = v.array(field).max(500)
  .refine(items => new Set(items).size === items.length, 'Expected distinct column fields.')

export const querySelectionShape = { filter: conditionSchema.exactOptional(), columns: columns.exactOptional() }
export const querySchema = v.strictObject({ ...querySelectionShape, sort: sort.exactOptional() })
export type Query = v.infer<typeof querySchema>
