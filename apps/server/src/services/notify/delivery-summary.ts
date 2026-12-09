import { v } from '@oxog/vld'
import { notificationDeliveryStatusSchema, submissionNotificationsSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { setSubmissionQueryTimeout } from '../submissions/query-compiler.js'

const aggregate = v.strictObject({
  kind: v.enum(['receipt', 'team']), status: notificationDeliveryStatusSchema, count: v.number().int().positive(),
})

export function createSubmissionNotificationsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const read = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}/notifications', method: 'get', operationId: 'getSubmissionNotifications',
    summary: 'Read email delivery statuses for a response', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }],
    responses: { 200: { description: 'Submission email delivery summary', schema: submissionNotificationsSchema } },
    async handler({ params }) {
      const id = submissionIdSchema.parse(params.id)
      const result = await read(async (tx, scope, authority) => {
        await setSubmissionQueryTimeout(tx)
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [response] = await tx.query(`
          SELECT f.workspace_id AS "workspaceId",
            COALESCE(fv.schema #> '{settings,notifications,respondentReceipt,enabled}' = 'true'::jsonb, false) AS receipt
          FROM core.submissions s
          JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
          WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
        `, [scope.tenantId, id, workspaces])
        if (typeof response?.workspaceId !== 'string') throw new WfError('submissions.not_found', 'The response was not found')
        if (authority !== tx) await requireFormWorkspace(authority, scope, 'submissions:read', response.workspaceId)
        const rows = await tx.query(`
          WITH notices AS (
            SELECT e.id, e.type, e.dispatched_at,
              e.payload->>'causationId' AS parent, e.payload->'data'->>'outcome' AS outcome
            FROM core.outbox e
            WHERE e.tenant_id = $1 AND e.payload->'subject'->>'id' = $2
              AND e.type IN ('submission.created', 'core.notify_team_requested', 'core.notify_team_completed', 'core.notify_receipt_completed', 'core.notify_receipt_pdf_requested')
          ), status AS (
            SELECT CASE WHEN req.type = 'submission.created' THEN 'receipt' ELSE 'team' END AS kind,
              COALESCE(done.outcome, d.status, 'queued') AS status
            FROM notices req
            LEFT JOIN core.document_render_jobs job ON job.tenant_id = $1 AND job.submission_id = $2
              AND job.receipt_email_event_id = req.id AND job.requested_by_kind = 'respondent'
            LEFT JOIN notices pdf ON pdf.parent = req.id AND pdf.type = 'core.notify_receipt_pdf_requested' AND job.id IS NOT NULL
            LEFT JOIN notices done ON done.parent = COALESCE(pdf.id, req.id) AND (
              (req.type = 'submission.created' AND done.type = 'core.notify_receipt_completed')
              OR (req.type = 'core.notify_team_requested' AND done.type = 'core.notify_team_completed')
            )
            LEFT JOIN core.event_deliveries d ON d.tenant_id = $1 AND d.event_id = COALESCE(pdf.id, req.id)
              AND d.consumer = CASE WHEN pdf.id IS NOT NULL THEN 'core.send-submission-receipt-pdf'
                WHEN req.type = 'submission.created' AND job.id IS NULL THEN 'core.send-submission-receipt'
                WHEN req.type = 'core.notify_team_requested' THEN 'core.send-team-notification' END
            WHERE req.type = 'core.notify_team_requested'
              OR (req.type = 'submission.created' AND $3::boolean
                AND (job.id IS NOT NULL OR d.id IS NOT NULL OR done.id IS NOT NULL OR req.dispatched_at IS NULL))
          )
          SELECT kind, status, count(*)::float8 AS count FROM status GROUP BY kind, status ORDER BY kind, status
        `, [scope.tenantId, id, response.receipt === true])
        const groups = rows.map(row => aggregate.parse(row))
        const receipt = groups.find(item => item.kind === 'receipt')?.status ?? null
        const team = groups.flatMap(({ kind, status, count }) => kind === 'team' ? [{ status, count }] : [])
        return { receipt, team }
      })
      return jsonResponse(submissionNotificationsSchema.parse(result), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
