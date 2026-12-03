import { v } from '@oxog/vld'
import { querySchema } from '@wrongform/builder-core/query'
import type { Query, QueryField } from '@wrongform/builder-core/query'
import { migrateSchema, pluginIdSchema, versionSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, SqlParameter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema, submissionListItemSchema, submissionSummarySchema, submissionsPageSchema } from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { enabledFields, engineFields } from '../builder-catalog/contributions.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'
import { submissionQueryFields } from './query-fields.js'
import type { SubmissionQueryField } from './query-fields.js'

type InboxKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
type QueryCatalog = ReadonlyMap<QueryField, SubmissionQueryField>
type Bind = (value: SqlParameter) => string
type Compiled = ReturnType<typeof compileSubmissionQuery>

const queryParameters: readonly HttpParameter[] = [
  { in: 'query', name: 'filter', required: false, schema: v.string().max(16_384) },
  { in: 'query', name: 'sort', required: false, schema: v.string().max(8_192) },
  { in: 'query', name: 'columns', required: false, schema: v.string().max(8_192) },
]
const edition = v.strictObject({ schema: v.unknown(), pluginLock: v.record(pluginIdSchema, versionSchema) })
const row = submissionSummarySchema.extend({
  createdAt: v.date(), updatedAt: v.date(), preview: v.record(v.string(), v.unknown()),
})
const versionJoin = `
  FROM core.submissions s
  JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id`
const formScope = `
  s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.workspace_id = $3 AND f.deleted_at IS NULL
  )`
export const submissionSummaryColumns = `
  s.id, s.form_id AS "formId", s.form_version_id AS "versionId", fv.version,
  s.number::float8 AS number, s.status, s.created_at AS "createdAt", s.updated_at AS "updatedAt",
  s.assignee_id AS "assigneeId", s.tags, s.respondent_email AS "respondentEmail",
  jsonb_build_object('locale', s.meta->>'locale', 'country', s.meta->>'country',
    'device', s.meta->>'device', 'source', s.meta->>'source') AS meta`

function requestQuery(search: URLSearchParams): Query {
  const values: Record<string, unknown> = {}
  for (const key of ['filter', 'sort', 'columns']) {
    const raw = search.get(key)
    if (raw === null) continue
    try { values[key] = JSON.parse(raw) } catch {
      throw new WfError('validation.submission_query', 'Use JSON for the response query')
    }
  }
  const parsed = querySchema.safeParse(values)
  if (!parsed.success) throw new WfError('validation.submission_query', 'The response query has an invalid shape')
  return parsed.data
}

async function currentCatalog(tx: SqlExecutor, kernel: InboxKernel, tenantId: string, formId: string, versionId: string | null) {
  if (!versionId) return submissionQueryFields(undefined, new Map())
  const [stored] = await tx.query(`
    SELECT fv.schema, fv.plugin_lock AS "pluginLock" FROM core.form_versions fv
    WHERE fv.tenant_id = $1 AND fv.form_id = $2 AND fv.id = $3
  `, [tenantId, formId, versionId])
  const publication = edition.parse(stored)
  const migrated = migrateSchema(publication.schema)
  if (!migrated.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const candidates = await effectivePluginInstallations(tx, tenantId)
  const available = new Set(Object.entries(publication.pluginLock).flatMap(([id, version]) => {
    const installed = candidates.get(id)
    return installed && installed.version === version && kernel.isCurrentPlugin?.(id, installed.candidate) ? [id] : []
  }))
  return submissionQueryFields(migrated.data, engineFields(enabledFields(kernel.registries, available)))
}

function positionAfter(order: Compiled['orderKeys']) {
  if (order.length === 1 && order[0]?.field === 'createdAt' && order[0].dir === 'desc') {
    return '(s.created_at, s.id) < (anchor.k0, anchor.id)'
  }
  let after = 's.id < anchor.id'
  for (const [index, { sql, dir }] of [...order.entries()].reverse()) {
    const key = 'anchor.k' + index
    after = `((${sql} ${dir === 'asc' ? '>' : '<'} ${key}) OR (${sql} IS NULL AND ${key} IS NOT NULL)
      OR (${sql} IS NOT DISTINCT FROM ${key} AND (${after})))`
  }
  return after
}

function previewSql(columns: readonly QueryField[], catalog: QueryCatalog, bind: Bind): string {
  const wanted = columns.flatMap((field, ordinal) => {
    const column = catalog.get(field)
    return column && column.storage !== 'column' ? [{ field, key: column.key, counted: column.storage === 'repeat', ordinal }] : []
  })
  if (!wanted.length) return `'{"cells":{},"truncatedColumns":[]}'::jsonb`
  return `(
    SELECT jsonb_build_object(
      'cells', COALESCE(jsonb_object_agg(field, value) FILTER (WHERE bytes <= 2048 AND total <= 16384), '{}'),
      'truncatedColumns', COALESCE(jsonb_agg(field ORDER BY ordinal) FILTER (WHERE bytes > 2048 OR total > 16384), '[]')
    )
    FROM (
      SELECT *, sum(CASE WHEN bytes <= 2048 THEN bytes + octet_length(field) + 8 ELSE 0 END)
        OVER (ORDER BY ordinal) AS total
      FROM (
        SELECT field, ordinal, value, COALESCE(octet_length(value::text), 4) AS bytes
        FROM jsonb_to_recordset(${bind(JSON.stringify(wanted))}::text::jsonb) AS wanted(field text, key text, counted boolean, ordinal int)
        CROSS JOIN LATERAL (
          SELECT CASE WHEN counted THEN to_jsonb(CASE WHEN jsonb_typeof(s."values"->wanted.key) = 'array'
            THEN jsonb_array_length(s."values"->wanted.key) ELSE 0 END) ELSE s."values"->wanted.key END AS value
        ) cell
      ) sized
    ) measured
  )`
}

async function readPage(tx: SqlExecutor, scope: { tenantId: string; formId: string; workspaceId: string },
  view: { query: Query; catalog: QueryCatalog; after: string | null; limit: number }) {
  const compiled = compileSubmissionQuery(view.query, view.catalog, [scope.tenantId, scope.formId, scope.workspaceId])
  const parameters = compiled.parameters
  function bind(value: SqlParameter) {
    parameters.push(value)
    return '$' + parameters.length
  }
  const { after } = view
  const anchor = after === null ? '' : `WITH anchor AS (
    SELECT s.id, ${compiled.orderKeys.map(({ sql }, index) => `${sql} AS k${index}`).join(', ')}
    ${versionJoin} WHERE ${formScope} AND s.id = ${bind(after)}
  )`
  const preview = previewSql(compiled.columns ?? [], view.catalog, bind)
  const rows = await tx.query(`
    ${anchor}
    SELECT ${submissionSummaryColumns}, ${preview} AS preview
    ${versionJoin} ${after === null ? '' : 'CROSS JOIN anchor'}
    WHERE ${formScope} AND (${compiled.where})
    ${after === null ? '' : `AND (${positionAfter(compiled.orderKeys)})`}
    ORDER BY ${compiled.orderBy} LIMIT ${bind(view.limit + 1)}
  `, parameters)
  return rows.map(raw => {
    const { createdAt, updatedAt, preview, ...summary } = row.parse(raw)
    return submissionListItemSchema.parse({ ...summary, ...preview, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })
  })
}

export function createSubmissionListRoute(kernel: InboxKernel): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/forms/{id}/submissions', method: 'get', operationId: 'listFormSubmissions', summary: 'List form responses',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }, ...paging, ...queryParameters],
    responses: { 200: { description: 'Response page and query fields', schema: submissionsPageSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const query = requestQuery(new URL(request.url).searchParams)
      const result = await withScope(async (tx, scope) => {
        await setSubmissionQueryTimeout(tx)
        const form = await loadForm(tx, scope, id, 'submissions:read')
        const hash = canonicalJsonHash({ filter: query.filter ?? null, sort: query.sort ?? [], version: form.currentVersionId })
        const collection = `submissions/${id}/${hash.slice(0, 32)}`
        const { limit, after } = pagination(request, collection, submissionIdSchema)
        const catalog = await currentCatalog(tx, kernel, scope.tenantId, form.id, form.currentVersionId)
        const rows = await readPage(tx, { tenantId: scope.tenantId, formId: form.id, workspaceId: form.workspaceId }, { query, catalog, after, limit })
        const fields = [...catalog].map(([field, column]) => ({
          field, kind: column.kind, ...(column.storage !== 'column' && { label: column.label }),
        }))
        return { ...page(collection, rows, limit), fields }
      })
      return jsonResponse(submissionsPageSchema.parse(result), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
