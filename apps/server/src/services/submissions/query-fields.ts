import { nodesInScope } from '@wrongform/builder-core'
import type { EngineFieldDefinition, ExprType } from '@wrongform/engine'
import type { FormSchema, Text } from '@wrongform/builder-core'
import type { QueryField } from '@wrongform/builder-core/query'

export const queryKinds = ['number', 'text', 'email', 'boolean', 'date', 'timestamp', 'tags', 'textList', 'json'] as const
export type QueryKind = (typeof queryKinds)[number]

export type SubmissionQueryField =
  | { readonly storage: 'column'; readonly kind: QueryKind; readonly sql: string }
  | { readonly storage: 'value'; readonly kind: QueryKind; readonly key: string; readonly label: Text }
  | { readonly storage: 'repeat'; readonly kind: 'number'; readonly key: string; readonly label: Text }

const builtIn = {
  number: { storage: 'column', kind: 'number', sql: 's.number' },
  status: { storage: 'column', kind: 'text', sql: 's.status' },
  createdAt: { storage: 'column', kind: 'timestamp', sql: 's.created_at' },
  updatedAt: { storage: 'column', kind: 'timestamp', sql: 's.updated_at' },
  assignee: { storage: 'column', kind: 'text', sql: 's.assignee_id' },
  tags: { storage: 'column', kind: 'tags', sql: 's.tags' },
  respondentEmail: { storage: 'column', kind: 'email', sql: 's.respondent_email' },
  version: { storage: 'column', kind: 'number', sql: 'fv.version' },
  'meta.locale': { storage: 'column', kind: 'text', sql: "s.meta->>'locale'" },
  'meta.country': { storage: 'column', kind: 'text', sql: "s.meta->>'country'" },
  'meta.device': { storage: 'column', kind: 'text', sql: "s.meta->>'device'" },
  'meta.source': { storage: 'column', kind: 'text', sql: "s.meta->>'source'" },
} as const satisfies Record<Exclude<QueryField, `values.${string}`>, SubmissionQueryField>

function queryKind(type: ExprType): QueryKind {
  if (typeof type !== 'string') {
    if (type.kind === 'list' && type.item === 'string') return 'textList'
    if (type.kind === 'union') {
      const kinds = new Set(type.types.filter(member => member !== 'null').map(queryKind))
      if (kinds.size === 1) return kinds.values().next().value ?? 'json'
    }
    return 'json'
  }
  switch (type) {
    case 'string': return 'text'
    case 'datetime': return 'timestamp'
    case 'number':
    case 'boolean':
    case 'date': return type
    default: return 'json'
  }
}

export function submissionQueryFields(schema: FormSchema | undefined,
  definitions: ReadonlyMap<string, EngineFieldDefinition>): ReadonlyMap<QueryField, SubmissionQueryField> {
  const fields = new Map<QueryField, SubmissionQueryField>(Object.entries(builtIn) as
    [keyof typeof builtIn, SubmissionQueryField][])
  if (!schema) return fields
  for (const node of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (node.kind === 'repeat') fields.set(`values.${node.key}.$count`, { storage: 'repeat', kind: 'number', key: node.key, label: node.label ?? { [schema.settings.defaultLocale]: node.key } })
    if (node.kind !== 'field') continue
    const definition = definitions.get(node.type)
    const expression = definition?.version === undefined || definition.version === node.typeVersion ? definition?.exprType : undefined
    const type = typeof expression === 'function' ? expression(node.props) : expression
    fields.set(`values.${node.key}`, { storage: 'value', kind: queryKind(type ?? 'unknown'), key: node.key, label: node.label ?? { [schema.settings.defaultLocale]: node.key } })
  }
  return fields
}
