import { v } from '@oxog/vld'
import { digestOpaqueToken, textSchema, workflowTrackingResponseSchema, workflowTrackingStepSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { openCorrectionWorkflowReview } from '../submissions/corrections.js'
import { createTrackingAuthorization } from './tracking-authorization.js'
import { locateTrackingTenant } from './tracking-location.js'

const record = v.strictObject({
  id: v.string(), number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  submittedAt: v.date(), status: v.string(), statuses: v.unknown(), correctionPending: v.boolean(), workspaceId: v.string(),
})
const statuses = v.array(v.object({ key: v.string(), label: textSchema }))
const notFound = () => new WfError('workflow.tracking.not_found', 'The tracking link was not found')

async function publicSteps(tx: SqlExecutor, tenantId: string, submissionId: string) {
  const rows = await tx.query(`
    WITH recent AS (
      SELECT r.state, r.id, v.definition FROM core.workflow_runs r JOIN core.workflow_versions v
        ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
      WHERE r.tenant_id = $1 AND r.submission_id = $2 AND v.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
        AND v.definition #>> '{settings,tracking,showSteps}' IN ('public','all')
      ORDER BY r.started_at DESC, r.id DESC LIMIT 20
    )
    SELECT step.details -> 'name' AS name, entry.at, entry.status FROM recent
    CROSS JOIN LATERAL (
      SELECT item ->> 'stepId' AS id, item ->> 'at' AS at, 'completed' AS status, ordinal AS position
      FROM jsonb_array_elements(recent.state -> 'history') WITH ORDINALITY AS history(item, ordinal)
      UNION ALL
      SELECT item ->> 'stepId', item ->> 'enteredAt', item ->> 'status', ordinal
      FROM jsonb_array_elements(recent.state -> 'tokens') WITH ORDINALITY AS token(item, ordinal)
      WHERE recent.definition #>> '{settings,tracking,showSteps}' = 'all'
    ) AS entry
    CROSS JOIN LATERAL (SELECT recent.definition -> 'steps' -> entry.id AS details) AS step
    WHERE step.details -> 'public' = 'true'::jsonb
    ORDER BY entry.at::timestamptz DESC, recent.id DESC, entry.position DESC LIMIT 100
  `, [tenantId, submissionId])
  return rows.toReversed().map(row => workflowTrackingStepSchema.parse(row))
}

export function createWorkflowTrackingRoute(database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>, masterKey: InstallationKeySource,
  content?: Pick<TenantContentReader, 'read'>, transport: 'path' | 'header' = 'path'): HttpRoute {
  const authorization = createTrackingAuthorization(masterKey)
  const legacy = transport === 'path'
  return {
    path: legacy ? '/api/public/v1/tracking/{token}' : '/api/public/v1/response-status',
    method: 'get', operationId: legacy ? 'readWorkflowTracking' : 'readResponseStatus',
    summary: legacy ? 'Read the public response receipt status' : 'Read the public response status with a Bearer credential',
    parameters: legacy ? [{ in: 'path', name: 'token', required: true, schema: v.string() }] : [],
    rateLimit: ({ clientIp }) => ({ namespace: 'workflow-tracking-ip', subject: clientIp ?? 'unavailable', limit: 90, windowMs: 60_000 }),
    responses: { 200: { description: 'Public response status', schema: workflowTrackingResponseSchema },
      404: { description: 'Unknown tracking link' }, 503: { description: 'The assigned organization database is unavailable' } },
    async handler({ params, request, customDomain }) {
      const credential = legacy ? params.token : /^Bearer ([^\s,]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
      const access = authorization.read(credential, new Date())
      if (!access) throw notFound()
      const digest = digestOpaqueToken(access.locator)
      const tenantId = await database.withPlatform('tenancy', tx =>
        locateTrackingTenant(tx, access.locator, digest, customDomain?.tenantId ?? null, content !== undefined))
      if (!tenantId) throw notFound()
      const tracking = await database.withTenant(tenantId, authority => {
        const read = async (tx: SqlExecutor) => {
          const [raw] = await tx.query(`
        SELECT s.id, s.number::text AS number, s.created_at AS "submittedAt", s.status, f.workspace_id AS "workspaceId",
          COALESCE(current.schema #> '{settings,statuses}', original.schema #> '{settings,statuses}') AS statuses,
          EXISTS (
            SELECT 1 FROM core.submission_correction_requests c
            JOIN core.workflow_tasks wt ON wt.tenant_id = c.tenant_id AND wt.id = c.workflow_task_id
            JOIN core.workflow_runs r ON r.tenant_id = wt.tenant_id AND r.id = wt.run_id
            JOIN core.workflow_versions v ON v.tenant_id = r.tenant_id AND v.workflow_id = r.workflow_id AND v.version = r.workflow_version
            WHERE c.tenant_id = s.tenant_id AND c.submission_id = s.id
              AND c.completed_at IS NULL AND c.expires_at > statement_timestamp()
              AND v.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
              AND v.definition #>> '{settings,tracking,showSteps}' = 'all'
              AND v.definition -> 'steps' -> wt.step_id -> 'public' = 'true'::jsonb
              AND ${openCorrectionWorkflowReview}
          ) AS "correctionPending"
        FROM core.submissions s JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
        JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.status = 'published' AND f.deleted_at IS NULL
        JOIN core.form_versions original ON original.tenant_id = f.tenant_id AND original.form_id = f.id AND original.id = s.form_version_id
        LEFT JOIN core.form_versions current ON current.tenant_id = f.tenant_id AND current.form_id = f.id AND current.id = f.current_version_id
        WHERE s.tenant_id = $1 AND s.tracking_token_hash = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
          AND (NOT $4::boolean OR s.verified_email_hash IS NULL)
          AND ($3::boolean OR EXISTS (SELECT 1 FROM core.workspaces w
            WHERE w.tenant_id = s.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL))
          AND EXISTS (SELECT 1 FROM core.workflows workflow JOIN core.workflow_versions version
            ON version.tenant_id = workflow.tenant_id AND version.workflow_id = workflow.id AND version.version = workflow.current_version
            WHERE workflow.tenant_id = s.tenant_id AND workflow.form_id = s.form_id AND workflow.status = 'published'
              AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb)
        `, [tenantId, digest, tx !== authority, access.kind === 'legacy'])
          if (!raw) throw notFound()
          const { id, number, submittedAt, status, correctionPending, statuses: formStatuses, workspaceId } = record.parse(raw)
          if (tx !== authority) {
            const [workspace] = await authority.query('SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL',
              [tenantId, workspaceId])
            if (!workspace) throw notFound()
          }
          const label = statuses.safeParse(formStatuses).data?.find(candidate => candidate.key === status)?.label ?? { en: status }
          const steps = await publicSteps(tx, tenantId, id)
          return workflowTrackingResponseSchema.parse({ number, submittedAt: submittedAt.toISOString(), status: label,
            ...(steps.length && { steps }),
            ...(correctionPending && { correctionPending }),
          })
        }
        return content ? content.read(tenantId, authority, read) : read(authority)
      })
      return jsonResponse(tracking, 200,
        { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' })
    },
  }
}
