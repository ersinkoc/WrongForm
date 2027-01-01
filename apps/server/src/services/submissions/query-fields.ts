import { nodesInScope } from '@wrongform/builder-core'
import type { EngineFieldDefinition, ExprType } from '@wrongform/engine'
import type { FieldNode, FormSchema, Text } from '@wrongform/builder-core'
import type { QueryField, QueryKind } from '@wrongform/builder-core/query'
import { choicePropsSchema } from '@wrongform/kernel'

export type { QueryKind }

export interface QueryOption {
  readonly value: string
  readonly label: Text
}

export type SubmissionQueryField =
  | { readonly storage: 'column'; readonly kind: QueryKind; readonly sql: string }
  | { readonly storage: 'value'; readonly kind: QueryKind; readonly key: string; readonly label: Text; readonly options?: readonly QueryOption[] }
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
  'meta.timeLimit': { storage: 'column', kind: 'text', sql: "s.meta->>'timeLimit'" },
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

/** Choices fixed in the publication. Data sources can change, so their labels are not known here. */
function fixedOptions(kind: QueryKind, props: FieldNode['props']): readonly QueryOption[] | undefined {
  if (kind !== 'text' && kind !== 'textList') return
  const choice = choicePropsSchema.safeParse({ options: props.options, optionsSource: props.optionsSource }).data
  if (!choice || (choice.optionsSource && choice.optionsSource.kind !== 'static')) return
  const options = (choice.options ?? []).filter(({ value }) => value !== '').map(({ value, label }) => ({ value, label }))
  return options.length ? options : undefined
}

/** Describes a field for API callers, with its choices only when they ask for them. */
export function describeQueryField(field: QueryField, column: SubmissionQueryField, includeOptions: boolean) {
  return { field, kind: column.kind, ...(column.storage !== 'column' && { label: column.label }),
    ...(includeOptions && column.storage === 'value' && column.options && { options: [...column.options] }) }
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
    const kind = queryKind(type ?? 'unknown')
    const options = fixedOptions(kind, node.props)
    fields.set(`values.${node.key}`, { storage: 'value', kind, key: node.key, label: node.label ?? { [schema.settings.defaultLocale]: node.key },
      ...(options && { options }) })
  }
  return fields
}
