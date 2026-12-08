import { v } from '@oxog/vld'
import { digestOpaqueToken, opaqueTokenSchema, tenantIdSchema, textSchema, workflowTrackingResponseSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'

const record = v.strictObject({
  number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
  submittedAt: v.date(), status: v.string(), statuses: v.unknown(),
})
const statuses = v.array(v.object({ key: v.string(), label: textSchema }))
const notFound = () => new WfError('workflow.tracking.not_found', 'The tracking link was not found')

export function createWorkflowTrackingRoute(database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>): HttpRoute {
  return {
    path: '/api/public/v1/tracking/{token}', method: 'get', operationId: 'readWorkflowTracking', summary: 'Read the public response receipt status',
    parameters: [{ in: 'path', name: 'token', required: true, schema: v.string() }],
    rateLimit: ({ clientIp }) => ({ namespace: 'workflow-tracking-ip', subject: clientIp ?? 'unavailable', limit: 90, windowMs: 60_000 }),
    responses: { 200: { description: 'Public response status', schema: workflowTrackingResponseSchema }, 404: { description: 'Unknown tracking link' } },
    async handler({ params, customDomain }) {
      const token = opaqueTokenSchema.safeParse(params.token)
      if (!token.success) throw notFound()
      const digest = digestOpaqueToken(token.data)
      const [located] = await database.withPlatform('tenancy', tx => tx.query(`
        SELECT tenant_id AS "tenantId" FROM core.submissions
        WHERE tracking_token_hash = $1 AND ($2::text IS NULL OR tenant_id = $2)
          AND deleted_at IS NULL AND anonymized_at IS NULL
      `, [digest, customDomain?.tenantId ?? null]))
      const parsed = tenantIdSchema.safeParse(located?.tenantId)
      if (!parsed.success) throw notFound()
      const tenantId = parsed.data
      const [raw] = await database.withTenant(tenantId, tx => tx.query(`
        SELECT s.number::text AS number, s.created_at AS "submittedAt", s.status,
          COALESCE(current.schema #> '{settings,statuses}', original.schema #> '{settings,statuses}') AS statuses
        FROM core.submissions s JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
        JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.status = 'published' AND f.deleted_at IS NULL
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        JOIN core.form_versions original ON original.tenant_id = f.tenant_id AND original.form_id = f.id AND original.id = s.form_version_id
        LEFT JOIN core.form_versions current ON current.tenant_id = f.tenant_id AND current.form_id = f.id AND current.id = f.current_version_id
        WHERE s.tenant_id = $1 AND s.tracking_token_hash = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
          AND EXISTS (SELECT 1 FROM core.workflows workflow JOIN core.workflow_versions version
            ON version.tenant_id = workflow.tenant_id AND version.workflow_id = workflow.id AND version.version = workflow.current_version
            WHERE workflow.tenant_id = s.tenant_id AND workflow.form_id = s.form_id AND workflow.status = 'published'
              AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb)
      `, [tenantId, digest]))
      if (!raw) throw notFound()
      const { number, submittedAt, status, statuses: formStatuses } = record.parse(raw)
      const label = statuses.safeParse(formStatuses).data?.find(candidate => candidate.key === status)?.label ?? { en: status }
      return jsonResponse(workflowTrackingResponseSchema.parse({ number, submittedAt: submittedAt.toISOString(), status: label }), 200,
        { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' })
    },
  }
}
