import { v } from '@oxog/vld'
import { analyticsVersionSchema, localeSchema, resolveText, textSchema, workflowAnalyticsListSchema, workflowAnalyticsSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { workflowIdSchema } from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const dayMs = 86_400_000
const workflowRow = v.strictObject({ formId: formIdSchema, name: v.string(), version: analyticsVersionSchema.nullable() })
const versionParameter = v.string().regex(/^[1-9][0-9]{0,9}$/u)
const periodParameter = v.enum(['7', '30', '90'])

export async function loadAnalyticsWorkflow(tx: SqlExecutor, tenantId: string, id: string) {
  const [row] = await tx.query(`
    SELECT form_id AS "formId", name, current_version AS version FROM core.workflows WHERE tenant_id = $1 AND id = $2
  `, [tenantId, id])
  if (!row) throw new WfError('workflow.not_found', 'The workflow was not found')
  return workflowRow.parse(row)
}

export async function readWorkflowAnalytics(tx: SqlExecutor, scope: { tenantId: string; now: Date; locale: string },
  workflowId: string, name: string, version: number | null, days: number) {
  const versions = await tx.query(`
    SELECT version FROM core.workflow_versions WHERE tenant_id = $1 AND workflow_id = $2 ORDER BY version DESC
  `, [scope.tenantId, workflowId])
  const availableVersions = versions.map(row => analyticsVersionSchema.parse(row.version))
  if (version === null || !availableVersions.includes(version)) {
    throw new WfError('workflow.not_found', 'The published workflow was not found')
  }
  const from = new Date(scope.now.getTime() - days * dayMs)
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const steps = await stepTotals(tx, scope.tenantId, workflowId, version, from, scope.now, scope.locale)
  return workflowAnalyticsSchema.parse({ name, version, availableVersions, from: from.toISOString(), asOf: scope.now.toISOString(), steps })
}

async function stepTotals(sql: SqlExecutor, tenantId: string, workflowId: string, version: number, from: Date, now: Date, locale: string) {
  const language = localeSchema.safeParse(locale).data ?? 'en'
  const rows = await sql.query(`
    WITH runs AS MATERIALIZED (
      SELECT id, state, step_started_at, status
      FROM core.workflow_runs
      WHERE tenant_id = $1 AND workflow_id = $2 AND workflow_version = $3
        AND (completed_at >= $4 OR status IN ('running', 'waiting'))
    ), finished AS (
      SELECT action->>'stepId' AS id, (action->>'at')::timestamptz AS ended,
        (runs.step_started_at ->> (action->>'tokenId'))::timestamptz AS entered
      FROM runs CROSS JOIN LATERAL jsonb_array_elements(runs.state->'history') AS action
    ), timings AS (
      SELECT id, count(*)::float8 AS completed, count(duration)::float8 AS measured,
        round(avg(duration))::float8 AS "averageMs",
        round(percentile_cont(0.5) WITHIN GROUP (ORDER BY duration))::float8 AS "medianMs"
      FROM (
        SELECT id, CASE WHEN entered <= ended THEN extract(epoch FROM ended - entered)::float8 * 1000 END AS duration
        FROM finished WHERE ended BETWEEN $4 AND $5
      ) samples GROUP BY id
    ), tasks AS (
      SELECT t.step_id AS id,
        count(*) FILTER (WHERE t.kind = 'approval' AND t.status = 'completed' AND t.decision = 'approved'
          AND t.completed_at BETWEEN $4 AND $5)::float8 AS approved,
        count(*) FILTER (WHERE t.kind = 'approval' AND t.status = 'completed' AND t.decision = 'rejected'
          AND t.completed_at BETWEEN $4 AND $5)::float8 AS rejected,
        count(*) FILTER (WHERE t.due_at BETWEEN $4 AND $5 AND t.status IN ('completed', 'expired', 'open'))::float8 AS deadlines,
        count(*) FILTER (WHERE t.due_at BETWEEN $4 AND $5 AND (t.status IN ('expired', 'open')
          OR (t.status = 'completed' AND t.completed_at > t.due_at)))::float8 AS breaches
      FROM core.workflow_tasks t JOIN runs ON runs.id = t.run_id
      WHERE t.tenant_id = $1 AND (t.completed_at BETWEEN $4 AND $5 OR t.due_at BETWEEN $4 AND $5)
      GROUP BY t.step_id
    ), waiting AS (
      SELECT token->>'stepId' AS id, $5::timestamptz - (token->>'enteredAt')::timestamptz AS age
      FROM runs CROSS JOIN LATERAL jsonb_array_elements(runs.state->'tokens') AS token
      WHERE runs.status IN ('running', 'waiting') AND token->>'status' = 'waiting'
    ), backlog AS (
      SELECT id, count(*)::float8 AS waiting,
        count(*) FILTER (WHERE age < interval '1 hour')::float8 AS "waitingUnderHour",
        count(*) FILTER (WHERE age >= interval '1 hour' AND age < interval '1 day')::float8 AS "waitingUnderDay",
        count(*) FILTER (WHERE age >= interval '1 day')::float8 AS "waitingDayOrMore"
      FROM waiting GROUP BY id
    ), ids AS (
      SELECT id FROM timings UNION SELECT id FROM tasks UNION SELECT id FROM backlog
    )
    SELECT ids.id, edition.definition->'steps'->ids.id->'name' AS name,
      COALESCE(timings.completed, 0) AS completed, COALESCE(timings.measured, 0) AS measured, "averageMs", "medianMs",
      COALESCE(tasks.approved, 0) AS approved, COALESCE(tasks.rejected, 0) AS rejected,
      COALESCE(tasks.deadlines, 0) AS deadlines, COALESCE(tasks.breaches, 0) AS breaches,
      COALESCE(backlog.waiting, 0) AS waiting, COALESCE("waitingUnderHour", 0) AS "waitingUnderHour",
      COALESCE("waitingUnderDay", 0) AS "waitingUnderDay", COALESCE("waitingDayOrMore", 0) AS "waitingDayOrMore"
    FROM ids LEFT JOIN timings USING (id) LEFT JOIN tasks USING (id) LEFT JOIN backlog USING (id)
    JOIN core.workflow_versions edition ON edition.tenant_id = $1 AND edition.workflow_id = $2 AND edition.version = $3
    ORDER BY waiting DESC, breaches DESC, ids.id
  `, [tenantId, workflowId, version, from, now])
  return rows.map(({ name, ...row }) => {
    const text = textSchema.safeParse(name).data
    return { ...row, name: (text && resolveText(text, language, 'en')) || row.id }
  })
}

export function createWorkflowAnalyticsRoutes(kernel: TenantManagementKernel, content?: Pick<TenantContentReader, 'read'>): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, content)
  const noStore = { 'Cache-Control': 'no-store' }
  return [{
    path: '/api/v1/forms/{id}/analytics/workflows', method: 'get', operationId: 'listFormAnalyticsWorkflows',
    summary: 'List published workflows for form analytics', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'Published workflows', schema: workflowAnalyticsListSchema } },
    async handler({ params }) {
      const formId = formIdSchema.parse(params.id)
      const items = await read(async (tx, scope, authority) => {
        await loadForm(tx, scope, formId, 'analytics:read', false, authority)
        return tx.query(`
          SELECT id, name, current_version AS version FROM core.workflows
          WHERE tenant_id = $1 AND form_id = $2 AND current_version IS NOT NULL ORDER BY name, id
        `, [scope.tenantId, formId])
      })
      return jsonResponse(workflowAnalyticsListSchema.parse({ items }), 200, noStore)
    },
  }, {
    path: '/api/v1/workflows/{id}/analytics', method: 'get', operationId: 'getWorkflowAnalytics',
    summary: 'Read workflow step durations, decisions, SLA and waiting totals', authentication: 'required',
    parameters: [
      { in: 'path', name: 'id', required: true, schema: workflowIdSchema },
      { in: 'query', name: 'version', required: false, schema: versionParameter },
      { in: 'query', name: 'days', required: false, schema: periodParameter },
    ],
    responses: { 200: { description: 'Workflow analytics', schema: workflowAnalyticsSchema } },
    async handler({ request, params }) {
      const id = workflowIdSchema.parse(params.id)
      const { searchParams } = new URL(request.url)
      const requested = searchParams.get('version')
      const parsed = requested === null ? null : analyticsVersionSchema.safeParse(Number(requested))
      if (parsed && !parsed.success) throw new WfError('validation.analytics_version', 'Enter a valid publication number')
      const report = await read(async (tx, scope, authority) => {
        const workflow = await loadAnalyticsWorkflow(tx, scope.tenantId, id)
        await loadForm(tx, scope, workflow.formId, 'analytics:read', false, authority)
        return readWorkflowAnalytics(tx, scope, id, workflow.name, parsed?.data ?? workflow.version, Number(searchParams.get('days') ?? 30))
      })
      return jsonResponse(report, 200, noStore)
    },
  }]
}
