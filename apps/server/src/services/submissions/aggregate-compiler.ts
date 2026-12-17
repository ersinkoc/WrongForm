import { v } from '@oxog/vld'
import type { AggregateQuery, Cond, QueryField } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, SqlParameter } from '@wrongform/kernel'
import type { SubmissionAggregateCatalog, SubmissionAggregateScope } from './aggregate-catalog.js'
import { createSubmissionQueryCompiler } from './query-compiler.js'

export const minimumGroupSize = 3
const dates = new Set(['date', 'timestamp'])
const aggregateFunction = { sum: 'sum', avg: 'avg', min: 'min', max: 'max' } as const
const cell = v.union([v.string(), v.custom<number>(value => typeof value === 'number'), v.boolean(), v.null()])
const aggregateRow = v.strictObject({ rows: v.array(v.array(cell)).max(100), suppressed: v.boolean() })
type AggregateCell = v.infer<typeof cell>

export class CorrectableAggregateOperands extends WfError {
  constructor(error: WfError) { super(error.code, error.message, error.details, error) }
}

function filterUsesCatalog(node: Cond, catalog: SubmissionAggregateCatalog): boolean {
  if ('field' in node) return catalog.has(node.field)
  if ('not' in node) return filterUsesCatalog(node.not, catalog)
  return ('and' in node ? node.and : node.or).every(child => filterUsesCatalog(child, catalog))
}

function invalidAggregate(field: QueryField, operation: string): never {
  throw new WfError('validation.submission_aggregate', 'This response field is unavailable for this aggregate operation', {
    issues: [{ code: 'validation.submission_aggregate', message: 'Choose an allowed field and aggregate operation.', path: [field, operation] }],
  })
}

function checkFilter(node: Cond, catalog: SubmissionAggregateCatalog): void {
  if ('and' in node || 'or' in node) {
    for (const child of 'and' in node ? node.and : node.or) checkFilter(child, catalog)
    return
  }
  if ('not' in node) return checkFilter(node.not, catalog)
  const entry = catalog.get(node.field) ?? invalidAggregate(node.field, node.op)
  const { choices } = entry
  if (!choices || node.op === 'isEmpty' || node.op === 'isNotEmpty') return
  if (node.op !== 'eq' && node.op !== 'neq' && node.op !== 'in') invalidAggregate(node.field, node.op)
  const operands = node.op === 'in' ? node.value : [node.value]
  if (operands.some(value => value !== null && (typeof value !== 'string' || !choices.has(value)))) {
    invalidAggregate(node.field, node.op)
  }
}

export function compileSubmissionAggregate(input: AggregateQuery, catalog: SubmissionAggregateCatalog, scope: SubmissionAggregateScope) {
  const { tenantId, formId, workspaceId, versionId } = scope
  const prefix: readonly SqlParameter[] = [tenantId, formId, workspaceId]
  const choicesByField = new Map<QueryField, string>()
  let usesFormFields = false
  const compiler = createSubmissionQueryCompiler(new Map([...catalog].map(([field, entry]) => [field, entry.column])),
    prefix, (field, column, bind) => {
      const entry = catalog.get(field)
      if (entry?.column.storage === 'value') usesFormFields = true
      if (!entry?.choices) return column
      const choices = bind(JSON.stringify(Object.fromEntries(entry.choices))) + '::text::jsonb'
      choicesByField.set(field, choices)
      const sql = `(CASE WHEN ${choices} ? (${column.sql}) THEN ${column.sql} END)`
      return { ...column, sql, empty: `${sql} IS NULL` }
    })

  if (input.filter) checkFilter(input.filter, catalog)
  const where = input.filter ? compiler.condition(input.filter) : 'TRUE'
  const dimensions = (input.groupBy ?? []).map(({ field, bucket }, index) => {
    if (!catalog.has(field)) return invalidAggregate(field, 'groupBy')
    const { sql, kind } = compiler.column(field, 'groupBy')
    const choices = choicesByField.get(field)
    const alias = 'd' + index
    if (dates.has(kind) && bucket) {
      const date = kind === 'timestamp' ? `${sql} AT TIME ZONE 'UTC'` : `${sql}::timestamp`
      const unit = compiler.bind(bucket)
      return { field, alias, sql: `to_char(date_trunc(${unit}::text, ${date}), 'YYYY-MM-DD')` }
    }
    if (!bucket && choices) return { field, alias, sql: `(${choices}->>(${sql}))` }
    if (!bucket && kind === 'boolean') return { field, alias, sql }
    return invalidAggregate(field, 'groupBy')
  })
  const measures = input.metrics.map(({ field, op, as }, index) => {
    const alias = 'm' + index
    if (field === undefined) return { field: as, alias, sql: 'count(*)' }
    if (!catalog.has(field)) return invalidAggregate(field, op)
    const { sql, kind } = compiler.column(field, op)
    let metric: string
    if (op === 'count') metric = `count(${sql})`
    else if (op === 'countDistinct') metric = `count(DISTINCT ${sql})`
    else if (kind === 'number') metric = `${aggregateFunction[op]}(${sql})`
    else return invalidAggregate(field, op)
    return { field: as, alias, sql: `CASE WHEN count(${sql}) >= ${minimumGroupSize} THEN ${metric} END` }
  })

  const columns = [...dimensions, ...measures]
  const outputs = new Map(columns.map(({ field, alias }) => [field, alias]))
  const order = new Map<string, 'ASC' | 'DESC'>()
  for (const { by, dir } of input.sort ?? []) {
    const alias = outputs.get(by)
    if (alias) order.set(alias, dir === 'asc' ? 'ASC' : 'DESC')
  }
  for (const { alias } of dimensions) if (!order.has(alias)) order.set(alias, 'ASC')
  const sorted = [...order].map(([alias, dir]) => `${alias} ${dir} NULLS LAST`).join(', ')
  const orderBy = sorted ? `ORDER BY ${sorted}` : ''
  const selected = columns.map(({ alias }) => alias).join(', ')
  const aliases = columns.map(({ sql, alias }) => `${sql} AS ${alias}`).join(', ')
  const groupBy = dimensions.length ? `GROUP BY ${dimensions.map((_, index) => index + 1).join(', ')}` : ''
  const publication = usesFormFields ? compiler.bind(versionId) : undefined
  const limit = compiler.bind(input.limit)
  return {
    keys: columns.map(({ field }) => field),
    parameters: compiler.parameters,
    statement: `
      WITH scoped_form AS (
        SELECT f.tenant_id, f.id
        FROM core.forms f
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        WHERE f.tenant_id = $1 AND f.id = $2 AND f.workspace_id = $3 AND f.deleted_at IS NULL
          ${publication ? `AND f.current_version_id = ${publication}` : ''}
      ), groups AS MATERIALIZED (
        SELECT ${aliases}, count(*) AS cohort
        FROM core.submissions s
        JOIN scoped_form f ON f.tenant_id = s.tenant_id AND f.id = s.form_id
        WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND (${where})
          ${publication ? `AND s.form_version_id = ${publication}` : ''}
        ${groupBy}
      ), shown AS (
        SELECT ${selected} FROM groups WHERE cohort = 0 OR cohort >= ${minimumGroupSize}
        ${orderBy} LIMIT ${limit}::integer
      )
      SELECT COALESCE((SELECT jsonb_agg(jsonb_build_array(${selected}) ${orderBy}) FROM shown), '[]'::jsonb) AS rows,
        EXISTS (SELECT 1 FROM groups WHERE cohort BETWEEN 1 AND ${minimumGroupSize - 1}) AS suppressed
      FROM scoped_form
    `,
  }
}

export async function readSubmissionAggregate(tx: SqlExecutor, scope: SubmissionAggregateScope,
  catalog: SubmissionAggregateCatalog, input: AggregateQuery) {
  let compiled: ReturnType<typeof compileSubmissionAggregate>
  try { compiled = compileSubmissionAggregate(input, catalog, scope) } catch (error) {
    if (error instanceof WfError && (error.code === 'validation.submission_aggregate' || error.code === 'validation.submission_query')
      && (input.groupBy ?? []).every(({ field }) => catalog.has(field))
      && input.metrics.every(({ field }) => field === undefined || catalog.has(field))
      && (!input.filter || filterUsesCatalog(input.filter, catalog))) {
      throw new CorrectableAggregateOperands(error)
    }
    throw error
  }
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const [stored] = await tx.query(compiled.statement, compiled.parameters)
  if (!stored) return { rows: [], suppressed: false }
  const { rows, suppressed } = aggregateRow.parse(stored)
  return {
    rows: rows.map(values => {
      if (values.length !== compiled.keys.length) throw new WfError('db.invalid_submission_aggregate', 'Unexpected aggregate columns')
      return Object.fromEntries(compiled.keys.map((key, index): [string, AggregateCell] => {
        const value = values[index] ?? null
        return [key, typeof value === 'number' && !Number.isFinite(value) ? null : value]
      }))
    }),
    suppressed,
  }
}
