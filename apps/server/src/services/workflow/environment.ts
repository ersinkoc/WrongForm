import { v } from '@oxog/vld'
import { evaluateExpression, parseExpression } from '@wrongform/engine'
import type { ExprFunctionDef, ExprRecord, ExprValue } from '@wrongform/engine'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { WorkflowEnvironment } from '@wrongform/workflow-engine'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { submissionFunctions } from '../submissions/submission-engine.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { workflowConditionFunctions } from '../scripts/workflow-conditions.js'
import type { WorkflowConditionLock } from '../scripts/workflow-conditions.js'

const rowSchema = v.strictObject({
  id: v.string(), formId: v.string(), workspaceId: v.string(), versionId: v.string(),
  status: v.string(), number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number), tags: v.array(v.string()), assigneeId: v.string().nullable(),
  createdAt: v.date(), updatedAt: v.date(), schema: v.unknown(), currentStatuses: v.unknown(), values: v.record(v.json<ExprValue>()),
  classification: v.string().nullable(), tenantSettings: v.unknown(),
})
export type WorkflowResponse = NonNullable<Awaited<ReturnType<typeof readWorkflowResponse>>>

export async function readWorkflowResponse(tx: SqlExecutor, tenantId: string, submissionId: string, lock = false, authority = tx) {
  const [raw] = await tx.query(`
    SELECT s.id, s.form_id AS "formId", f.workspace_id AS "workspaceId", s.form_version_id AS "versionId",
      s.status, s.number::text AS number, s.tags, s.assignee_id AS "assigneeId", s.created_at AS "createdAt", s.updated_at AS "updatedAt",
      s."values", v.schema, t.settings AS "tenantSettings",
      current_version.schema #> '{settings,statuses}' AS "currentStatuses",
      (SELECT i.data ->> 'key' FROM core.submission_insights i WHERE i.tenant_id = s.tenant_id
        AND i.submission_id = s.id AND i.kind = 'classification' AND i.content_revision = s.content_revision
        ORDER BY i.created_at DESC, i.id DESC LIMIT 1) AS classification
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions v ON v.tenant_id = s.tenant_id AND v.form_id = s.form_id AND v.id = s.form_version_id
    LEFT JOIN core.form_versions current_version
      ON current_version.tenant_id = f.tenant_id AND current_version.form_id = f.id AND current_version.id = f.current_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    ${lock ? 'FOR NO KEY UPDATE OF s' : ''}
  `, [tenantId, submissionId])
  if (!raw) return
  const { schema: source, tenantSettings, currentStatuses, ...response } = rowSchema.parse(raw)
  const schema = migrateSchema(source)
  if (!schema.success) throw new WfError('db.invalid_form_schema', 'The response publication is unavailable')
  const statuses = v.array(v.object({ key: v.string() })).safeParse(currentStatuses)
  const settings = authority === tx ? tenantSettings : (await authority.query(
    "SELECT settings FROM core.tenants WHERE id = $1 AND status = 'active'", [tenantId],
  ))[0]?.settings
  if (settings === undefined) return
  return { ...response, schema: schema.data, statuses: statuses.success ? statuses.data : schema.data.settings.statuses,
    timezone: storedTenantSettings.parse(settings).timezone }
}

export function workflowEnvironment(response: WorkflowResponse, now: string, functions: ReadonlyMap<string, ExprFunctionDef>): WorkflowEnvironment {
  const locale = response.schema.settings.defaultLocale
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: response.timezone,
    year: 'numeric', month: '2-digit', day: '2-digit' })
  return {
    now,
    evaluate(source, state) {
      const ast = parseExpression(source)
      if (!ast.success) throw new WfError('validation.workflow_expression', 'The workflow expression is invalid')
      const byStep: ExprRecord = Object.fromEntries(state.history.map(entry => [entry.stepId, {
        outcome: entry.outcome, data: v.record(v.json<ExprValue>()).parse(entry.data ?? {}),
        completedBy: entry.actor && 'id' in entry.actor ? entry.actor.id : null,
      }]))
      const result = evaluateExpression(ast.data, {
        values: response.values, functions, locale,
        context: {
          now, today: date.format(new Date(now)), step: byStep,
          run: { vars: v.record(v.json<ExprValue>()).parse(state.vars) },
          submission: { number: response.number, status: response.status, tags: response.tags,
            createdAt: response.createdAt.toISOString(), ai: { classification: response.classification } },
        },
      })
      if (result.diagnostics.length > 0) throw new WfError('validation.workflow_expression', 'The workflow expression could not be evaluated')
      return result.value
    },
  }
}

export async function workflowFunctions(tx: SqlExecutor, tenantId: string, registries: WrongformKernel['registries'],
  scriptLock?: WorkflowConditionLock, authority = tx) {
  const installed = await effectivePluginInstallations(authority, tenantId)
  return workflowConditionFunctions(tx, tenantId, submissionFunctions(registries, new Set(installed.keys())), scriptLock)
}
