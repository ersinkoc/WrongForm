import { v } from '@oxog/vld'
import { defaultSubmissionColumns, inboxPaymentStatusSchema, querySchema } from '@wrongform/builder-core/query'
import type { InboxPaymentStatus, Query, QueryField, SubmissionListItem } from '@wrongform/builder-core/query'
import { can, dashboardSavedViewLimit, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, SqlParameter, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { inboxWorkflowStatusSchema, inboxWorkflowStepSchema, submissionIdSchema, submissionListItemSchema, submissionsPageSchema } from '../../api/schemas/submissions.js'
import type { WorkflowInboxFilter } from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { readFormData, requireFormPermission, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { formHasPayments, paymentStateSql, paymentTotalsSql } from '../payments/payment-snapshot.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'
import { describeQueryField } from './query-fields.js'
import type { SubmissionQueryField } from './query-fields.js'
import { readLatestSubmissionNumber } from './response-notices.js'
import { currentSubmissionQueryCatalog, omitProtectedColumns } from './query-catalog.js'
import { readSavedView, savedViewIdSchema } from './saved-views.js'
import { serializeSubmissionSummary, submissionSummaryColumns, submissionSummaryRow } from './submission-record.js'

type InboxKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
type QueryCatalog = ReadonlyMap<QueryField, SubmissionQueryField>
type Bind = (value: SqlParameter) => string
type Compiled = ReturnType<typeof compileSubmissionQuery>

const queryParameters: readonly HttpParameter[] = [
  { in: 'query', name: 'filter', required: false, schema: v.string().max(16_384) },
  { in: 'query', name: 'sort', required: false, schema: v.string().max(8_192) },
  { in: 'query', name: 'columns', required: false, schema: v.string().max(8_192) },
  { in: 'query', name: 'workflowStatus', required: false, schema: inboxWorkflowStatusSchema },
  { in: 'query', name: 'workflowStep', required: false, schema: inboxWorkflowStepSchema },
  { in: 'query', name: 'includePaymentStatus', required: false, schema: v.enum(['true', 'false']) },
  { in: 'query', name: 'includeOptions', required: false, schema: v.enum(['true', 'false']) },
  { in: 'query', name: 'paymentStatus', required: false, schema: inboxPaymentStatusSchema },
  { in: 'query', name: 'view', required: false, schema: savedViewIdSchema },
]
const row = submissionSummaryRow.extend({ preview: v.record(v.string(), v.unknown()), paymentStatus: inboxPaymentStatusSchema.exactOptional() })
const responsePaymentScope = 'p.tenant_id = $1 AND p.form_id = $2 AND p.consumed_by = s.id'
const versionJoin = `
  FROM core.submissions s
  JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id`
const formScope = `
  s.tenant_id = $1 AND s.form_id = $2 AND s.number <= $4 AND s.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.workspace_id = $3 AND f.deleted_at IS NULL
  )`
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

function positionAfter(order: Compiled['orderKeys']) {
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

async function readPage(tx: SqlExecutor, scope: { tenantId: string; formId: string; workspaceId: string; latestNumber: number },
  view: { query: Query; catalog: QueryCatalog; after: string | null; limit: number; workflow: WorkflowInboxFilter; includeRespondentEmail: boolean;
    paymentStatus: InboxPaymentStatus | undefined; hasPayments: boolean | undefined }) {
  const compiled = compileSubmissionQuery(view.query, view.catalog, [scope.tenantId, scope.formId, scope.workspaceId, scope.latestNumber])
  const parameters = compiled.parameters
  function bind(value: SqlParameter) {
    parameters.push(value)
    return '$' + parameters.length
  }
  const { after } = view
  let anchor = ''
  let anchorJoin = ''
  let seek = ''
  if (after !== null) {
    const id = bind(after)
    const anchorSource = `${versionJoin} WHERE ${formScope} AND s.id = ${id}`
    const [order] = compiled.orderKeys
    if (compiled.orderKeys.length === 1 && order?.field === 'createdAt' && order.dir === 'desc') {
      seek = `AND (s.created_at, s.id) < ((SELECT s.created_at ${anchorSource}), ${id})`
    } else {
      anchor = `WITH anchor AS (
        SELECT s.id, ${compiled.orderKeys.map(({ sql }, index) => `${sql} AS k${index}`).join(', ')}
        ${anchorSource}
      )`
      anchorJoin = 'CROSS JOIN anchor'
      seek = `AND (${positionAfter(compiled.orderKeys)})`
    }
  }
  const preview = previewSql(compiled.columns ?? [], view.catalog, bind)
  const { status, step } = view.workflow
  const workflow = status || step ? `AND EXISTS (
    SELECT 1 FROM core.workflow_runs r
    JOIN core.workflows w ON w.tenant_id = r.tenant_id AND w.id = r.workflow_id AND w.form_id = s.form_id
    WHERE r.tenant_id = s.tenant_id AND r.submission_id = s.id
      ${status ? `AND r.status = ${bind(status)}` : ''}
      ${step ? `AND r.status IN ('running','waiting') AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.state -> 'tokens') AS token
        WHERE token ->> 'status' = 'waiting' AND NOT (token ? 'join')
          AND w.id || ':' || (token ->> 'stepId') = ${bind(step)}
      )` : ''}
  )` : ''
  const { paymentStatus, hasPayments } = view
  const paidFilter = paymentStatus !== undefined && paymentStatus !== 'none'
  const paymentJoin = paidFilter ? `JOIN core.payment_intents p ON ${responsePaymentScope} ${paymentTotalsSql}` : ''
  const paymentFilter = paidFilter ? `AND ${paymentStateSql} = ${bind(paymentStatus)}::text`
    : paymentStatus === 'none' && hasPayments ? `AND NOT EXISTS (SELECT 1 FROM core.payment_intents p WHERE ${responsePaymentScope})` : ''
  let paymentColumn = ''
  if (paidFilter) paymentColumn = `, ${paymentStateSql} AS "paymentStatus"`
  else if (hasPayments === false || paymentStatus === 'none') paymentColumn = `, 'none' AS "paymentStatus"`
  else if (hasPayments) paymentColumn = `, coalesce((SELECT ${paymentStateSql} FROM core.payment_intents p ${paymentTotalsSql}
    WHERE ${responsePaymentScope}), 'none') AS "paymentStatus"`
  const rows = await tx.query(`
    ${anchor}
    SELECT ${submissionSummaryColumns(view.includeRespondentEmail)}, ${preview} AS preview ${paymentColumn}
    ${versionJoin} ${anchorJoin} ${paymentJoin}
    WHERE ${formScope} AND (${compiled.where}) ${workflow} ${paymentFilter}
    ${seek}
    ORDER BY ${compiled.orderBy} LIMIT ${bind(view.limit + 1)}
  `, parameters)
  return rows.map(raw => {
    const { preview, paymentStatus, ...summary } = row.parse(raw)
    return submissionListItemSchema.parse({ ...serializeSubmissionSummary(summary), ...preview, ...(paymentStatus && { paymentStatus }) })
  })
}

async function workflowOptions(tx: SqlExecutor, tenantId: string, formId: string) {
  return tx.query(`
    SELECT DISTINCT ON (w.id, token ->> 'stepId')
      w.id || ':' || (token ->> 'stepId') AS key, w.name AS workflow,
      v.definition -> 'steps' -> (token ->> 'stepId') -> 'name' AS name
    FROM core.workflow_runs r
    JOIN core.workflows w ON w.tenant_id = r.tenant_id AND w.id = r.workflow_id AND w.form_id = $2
    JOIN core.workflow_versions v ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
    JOIN core.submissions s ON s.tenant_id = r.tenant_id AND s.id = r.submission_id AND s.form_id = w.form_id
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    CROSS JOIN LATERAL jsonb_array_elements(r.state -> 'tokens') AS token
    WHERE r.tenant_id = $1 AND r.status IN ('running', 'waiting') AND token ->> 'status' = 'waiting' AND NOT (token ? 'join')
      AND v.definition -> 'steps' -> (token ->> 'stepId') -> 'name' IS NOT NULL
    ORDER BY w.id, token ->> 'stepId', r.workflow_version DESC
    LIMIT 200
  `, [tenantId, formId])
}

function selectedCell(row: SubmissionListItem, field: QueryField) {
  switch (field) {
    case 'assignee': return row.assigneeId
    case 'meta.locale': return row.meta.locale
    case 'meta.country': return row.meta.country
    case 'meta.device': return row.meta.device
    case 'meta.source': return row.meta.source
    case 'meta.timeLimit': return row.meta.timeLimit
    case 'number':
    case 'status':
    case 'createdAt':
    case 'updatedAt':
    case 'respondentEmail':
    case 'tags':
    case 'version': return row[field]
    default: return row.cells[field] ?? null
  }
}

export async function readDashboardSavedView(tx: SqlExecutor, authority: SqlExecutor, kernel: InboxKernel, scope: FormScope,
  form: Awaited<ReturnType<typeof loadForm>>, viewId: string, includeOptions: boolean) {
  await requireFormWorkspace(authority, scope, 'submissions:read', form.workspaceId)
  await setSubmissionQueryTimeout(tx)
  const view = await readSavedView(tx, scope, form.id, viewId)
  const { catalog, statuses, protectedFields } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, form.id, form.currentVersionId, authority)
  const query = omitProtectedColumns({ ...view.query, columns: [...new Set<QueryField>(['number', ...(view.query.columns ?? defaultSubmissionColumns)])] }, protectedFields)
  const columns = (query.columns ?? []).flatMap(field => {
    const column = catalog.get(field)
    return column ? [describeQueryField(field, column, includeOptions)] : []
  })
  const pageScope = { tenantId: scope.tenantId, formId: form.id, workspaceId: form.workspaceId }
  const latestNumber = await readLatestSubmissionNumber(tx, pageScope)
  const rows = await readPage(tx, { ...pageScope, latestNumber }, {
    query, catalog, after: null, limit: dashboardSavedViewLimit, workflow: {}, includeRespondentEmail: !protectedFields.has('respondentEmail'),
    paymentStatus: undefined, hasPayments: undefined,
  })
  return {
    name: view.name, columns, statuses, hasMore: rows.length > dashboardSavedViewLimit,
    rows: rows.slice(0, dashboardSavedViewLimit).map(row => ({
      id: row.id, number: row.number, truncatedColumns: row.truncatedColumns,
      cells: Object.fromEntries(columns.map(({ field }) => [field, selectedCell(row, field)])),
    })),
  }
}

export function createSubmissionListReader(kernel: InboxKernel, database?: Pick<DatabasePools, 'withTenantReplica'>,
  reader?: Pick<TenantContentReader, 'read'>, audience: 'rest' | 'mcp' = 'rest') {
  const withScope = withFormReadScope(kernel, reader)
  return async (id: string, request: Request) => {
    const search = new URL(request.url).searchParams
    const direct = requestQuery(search)
    const selectedView = search.get('view')
    const status = search.get('workflowStatus')
    const step = search.get('workflowStep')
    const workflow = { ...(status && { status: inboxWorkflowStatusSchema.parse(status) }), ...(step && { step: inboxWorkflowStepSchema.parse(step) }) }
    const requestedPayment = search.get('paymentStatus')
    const paymentStatus = audience === 'rest' && requestedPayment !== null ? inboxPaymentStatusSchema.parse(requestedPayment) : undefined
    const includeOptions = audience === 'rest' && search.get('includeOptions') === 'true'
    const includePayments = audience === 'rest' && (paymentStatus !== undefined || search.get('includePaymentStatus') === 'true')
    const result = await withScope(async (content, scope, authority) => {
      await setSubmissionQueryTimeout(content)
      const form = await loadForm(content, scope, id, 'submissions:read')
      if (content !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', form.workspaceId)
      if (status || step) requireFormPermission(scope, 'workflows:manage', form.workspaceId)
      const read = async (tx: SqlExecutor) => {
        if (tx !== content) await setSubmissionQueryTimeout(tx)
        const preset = selectedView === null ? null : await readSavedView(tx, scope, form.id, savedViewIdSchema.parse(selectedView))
        const query = { ...preset?.query, ...direct }
        const hash = canonicalJsonHash({ filter: query.filter ?? null, sort: query.sort ?? [], version: form.currentVersionId,
          view: preset ? [preset.id, preset.revision] : null, ...(audience === 'mcp' && { audience }), ...(status || step ? { workflow } : {}),
          ...(paymentStatus && { paymentStatus }) })
        const collection = `submissions/${id}/${hash.slice(0, 32)}`
        const { limit, after } = pagination(request, collection, submissionIdSchema)
        const { catalog, statuses, protectedFields } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, form.id, form.currentVersionId,
          content === authority ? tx : authority, audience)
        const pageScope = { tenantId: scope.tenantId, formId: form.id, workspaceId: form.workspaceId }
        const latestNumber = await readLatestSubmissionNumber(tx, pageScope)
        const hasPayments = includePayments ? await formHasPayments(tx, scope.tenantId, form.id) : undefined
        const rows = await readPage(tx, { ...pageScope, latestNumber }, {
          query: audience === 'mcp' ? query : omitProtectedColumns(query, protectedFields), catalog, after, limit, workflow,
          includeRespondentEmail: !protectedFields.has('respondentEmail'), paymentStatus, hasPayments,
        })
        const fields = [...catalog].map(([field, column]) => describeQueryField(field, column, includeOptions))
        const workflowSteps = audience === 'rest' && can(scope.permissions, 'workflows:manage', { workspaceId: form.workspaceId })
          ? await workflowOptions(tx, scope.tenantId, form.id) : undefined
        return { ...page(collection, rows, limit), latestNumber, fields, ...(workflowSteps && { workflowSteps }),
          ...(hasPayments !== undefined && { hasPayments }), form: { id: form.id, title: form.title, workspaceId: form.workspaceId, statuses } }
      }
      return content === authority ? readFormData(database, authority, scope.tenantId, read) : read(content)
    })
    return submissionsPageSchema.parse(result)
  }
}

export function createSubmissionListRoute(kernel: InboxKernel, database?: Pick<DatabasePools, 'withTenantReplica'>,
  reader?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const list = createSubmissionListReader(kernel, database, reader)
  return {
    path: '/api/v1/forms/{id}/submissions', method: 'get', operationId: 'listFormSubmissions', summary: 'List form responses',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }, ...paging, ...queryParameters],
    responses: { 200: { description: 'Response page and query fields', schema: submissionsPageSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      return jsonResponse(await list(id, request), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
