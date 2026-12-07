import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, SqlParameter } from '@wrongform/kernel'
import type { Cond, Query, QueryField } from '@wrongform/builder-core/query'
import type { QueryKind, SubmissionQueryField } from './query-fields.js'

type Bind = (value: SqlParameter) => string
type Leaf = Extract<Cond, { field: QueryField }>
type Operand = string | number | boolean

const ordered = new Set<QueryKind>(['number', 'text', 'email', 'date', 'timestamp'])
const textKinds = new Set<QueryKind>(['text', 'email'])
const comparison = { lt: '<', lte: '<=', gt: '>', gte: '>=' } as const
const casts = { number: 'numeric', text: 'text', email: 'citext', boolean: 'boolean', date: 'date', timestamp: 'timestamptz' } as const
const date = v.iso.date()
const timestamp = v.iso.datetime({ offset: true })
const jsonList = v.array(v.string())
const unpairedSurrogate = /[\uD800-\uDFFF]/u
type ScalarKind = keyof typeof casts

function invalidQuery(field: QueryField, operation: string): never {
  throw new WfError('validation.submission_query', 'This response field does not support the requested operation', {
    issues: [{ code: 'validation.submission_query', message: 'Choose an available field and a compatible operator.', path: [field, operation] }],
  })
}

function supportedText(value: string): boolean {
  return !value.includes('\0') && !unpairedSurrogate.test(value)
}

function scalar(kind: ScalarKind, input: unknown): Operand | undefined {
  switch (kind) {
    case 'number': return typeof input === 'number' && Number.isFinite(input) ? input : undefined
    case 'boolean': return typeof input === 'boolean' ? input : undefined
    case 'date': return date.safeParse(input).data
    case 'timestamp': return timestamp.safeParse(input).data
    default: return typeof input === 'string' && supportedText(input) ? input : undefined
  }
}

function scalarKind(kind: QueryKind): kind is ScalarKind {
  return Object.hasOwn(casts, kind)
}

interface Expression {
  readonly sql: string
  readonly empty: string
  readonly kind: QueryKind
}

function expression(field: SubmissionQueryField, bind: Bind): Expression {
  const { kind } = field
  if (field.storage === 'column') {
    const { sql } = field
    const empty = kind === 'tags' ? `cardinality(${sql}) = 0` : textKinds.has(kind) ? `${sql} = ''` : 'FALSE'
    return { kind, sql, empty: `(${sql} IS NULL OR ${empty})` }
  }
  const key = bind(field.key) + '::text'
  const raw = `s."values"->${key}`
  if (field.storage === 'repeat') {
    const sql = `(CASE WHEN jsonb_typeof(${raw}) = 'array' THEN jsonb_array_length(${raw}) ELSE 0 END)`
    return { kind, sql, empty: `${sql} = 0` }
  }
  if (kind === 'textList') {
    const sql = `(CASE WHEN jsonb_typeof(${raw}) = 'array' THEN ${raw} END)`
    return { kind, sql, empty: `COALESCE(${sql} = '[]', TRUE)` }
  }
  if (!scalarKind(kind)) {
    const sql = `NULLIF(${raw}, 'null')`
    return { kind, sql, empty: `COALESCE(${sql} IN ('""', '[]', '{}'), TRUE)` }
  }
  const text = `s."values"->>${key}`
  const jsonType = kind === 'number' || kind === 'boolean' ? kind : 'string'
  const valid = kind === 'date' || kind === 'timestamp'
    ? ` AND ${text} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}${kind === 'date' ? '$' : 'T'}' AND pg_input_is_valid(${text}, '${casts[kind]}')` : ''
  const sql = `(CASE WHEN jsonb_typeof(${raw}) = '${jsonType}'${valid} THEN (${text})::${casts[kind]} END)`
  return { kind, sql, empty: textKinds.has(kind) ? `COALESCE(${sql} = '', TRUE)` : `${sql} IS NULL` }
}

function compileLeaf(condition: Leaf, column: Expression, bind: Bind): string {
  const { field, op } = condition
  const { sql, kind, empty } = column
  function parameter(value: unknown): string {
    if (scalarKind(kind)) {
      const typed = scalar(kind, value)
      if (typed === undefined) return invalidQuery(field, op)
      return bind(typed) + '::' + casts[kind]
    }
    if ((kind === 'tags' || kind === 'textList') && !jsonList.safeParse(value).success) return invalidQuery(field, op)
    const encoded = JSON.stringify(value, (key, item: unknown) => {
      if (!supportedText(key) || (typeof item === 'string' && !supportedText(item))) return invalidQuery(field, op)
      return item
    })
    const json = bind(encoded) + '::text::jsonb'
    return kind === 'tags' ? `ARRAY(SELECT jsonb_array_elements_text(${json}))` : json
  }

  switch (op) {
    case 'isEmpty': return empty
    case 'isNotEmpty': return `NOT (${empty})`
    case 'eq':
    case 'neq': {
      if (condition.value === null) return `${sql} IS ${op === 'neq' ? 'NOT ' : ''}NULL`
      return `${sql} ${op === 'eq' ? '=' : 'IS DISTINCT FROM'} ${parameter(condition.value)}`
    }
    case 'lt': case 'lte': case 'gt': case 'gte':
      if (!ordered.has(kind)) return invalidQuery(field, op)
      return `${sql} ${comparison[op]} ${parameter(condition.value)}`
    case 'between':
      if (!ordered.has(kind)) return invalidQuery(field, op)
      return `${sql} BETWEEN ${parameter(condition.value[0])} AND ${parameter(condition.value[1])}`
    case 'in': {
      if (!scalarKind(kind)) return invalidQuery(field, op)
      const nonNull = condition.value.filter(value => value !== null)
      const alternatives = []
      if (nonNull.length > 0) alternatives.push(`${sql} IN (${nonNull.map(parameter).join(', ')})`)
      if (nonNull.length !== condition.value.length) alternatives.push(`${sql} IS NULL`)
      return `(${alternatives.join(' OR ')})`
    }
    case 'contains':
    case 'startsWith': {
      if (!supportedText(condition.value)) return invalidQuery(field, op)
      if (op === 'contains' && kind === 'tags') return `${sql} @> ARRAY[${bind(condition.value)}::text]`
      if (op === 'contains' && kind === 'textList') return `${sql} @> jsonb_build_array(${bind(condition.value)}::text)`
      if (!textKinds.has(kind)) return invalidQuery(field, op)
      const escaped = condition.value.replace(/[!%_]/g, '!$&')
      return `${sql} ILIKE ${bind((op === 'contains' ? '%' : '') + escaped + '%')}::text ESCAPE '!'`
    }
  }
}

export function createSubmissionQueryCompiler(catalog: ReadonlyMap<QueryField, SubmissionQueryField>,
  prefix: readonly SqlParameter[], restrict?: (field: QueryField, column: Expression, bind: Bind) => Expression) {
  const parameters = [...prefix]
  function bind(value: SqlParameter) {
    parameters.push(value)
    return '$' + parameters.length
  }
  const expressions = new Map<QueryField, Expression>()
  function lookup(field: QueryField, operation: string): SubmissionQueryField {
    return catalog.get(field) ?? invalidQuery(field, operation)
  }
  function column(field: QueryField, operation: string): Expression {
    const known = expressions.get(field)
    if (known) return known
    const compiled = expression(lookup(field, operation), bind)
    const restricted = restrict?.(field, compiled, bind) ?? compiled
    expressions.set(field, restricted)
    return restricted
  }
  function condition(node: Cond): string {
    if ('and' in node) return `(${node.and.map(condition).join(' AND ')})`
    if ('or' in node) return `(${node.or.map(condition).join(' OR ')})`
    if ('not' in node) return `(${condition(node.not)}) IS NOT TRUE`
    return `(${compileLeaf(node, column(node.field, node.op), bind)})`
  }
  return { bind, lookup, column, condition, parameters }
}

export function compileSubmissionQuery(input: Query, catalog: ReadonlyMap<QueryField, SubmissionQueryField>,
  prefix: readonly SqlParameter[] = []) {
  const { lookup, column, condition, parameters } = createSubmissionQueryCompiler(catalog, prefix)
  for (const field of input.columns ?? []) lookup(field, 'columns')
  const where = input.filter ? condition(input.filter) : 'TRUE'
  const orderKeys = (input.sort?.length ? input.sort : [{ field: 'createdAt', dir: 'desc' }] as const).map(({ field, dir }) => {
    const { sql, kind } = column(field, 'sort')
    if (!scalarKind(kind)) return invalidQuery(field, 'sort')
    return { field, sql, dir }
  })
  const orderBy = [...orderKeys.map(({ sql, dir }) => `${sql} ${dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`), 's.id DESC'].join(', ')
  return { where, orderBy, orderKeys, parameters, columns: input.columns }
}

export async function setSubmissionQueryTimeout(tx: SqlExecutor): Promise<void> {
  await tx.query("SET LOCAL statement_timeout = '2s'")
}
