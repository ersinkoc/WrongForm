import { v } from '@oxog/vld'
import { submissionIdSchema } from '@wrongform/builder-core/query'
import { can, submissionTextInsightsSchema, WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { jsonResponse } from '../../../http/json.js'
import type { HttpRoute } from '../../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormReadScope } from '../../forms/form-access.js'
import { submissionRevisionSchema, submissionTag } from '../../submissions/metadata.js'
import { ifMatch } from '../../tenancy/record-revision.js'

const stored = v.strictObject({ workspaceId: v.string(), revision: submissionRevisionSchema, insights: submissionTextInsightsSchema })

export function createSubmissionInsightsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}/ai/insights', method: 'get', operationId: 'listSubmissionTextInsights',
    summary: 'Read the automatic analyses of the current response revision', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    responses: { 200: { description: 'Current automatic text analysis results', schema: submissionTextInsightsSchema } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const insights = await withScope(async (tx, scope, authority) => {
        if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [raw] = await tx.query(`
          SELECT w.id AS "workspaceId", s.revision::text AS revision, COALESCE((
            SELECT jsonb_agg(jsonb_build_object('kind', result.kind, 'data', result.data) ORDER BY result.kind)
            FROM (
              SELECT DISTINCT ON (i.kind) i.kind, i.data FROM core.submission_insights i
              WHERE i.tenant_id = $1 AND i.submission_id = s.id AND i.content_revision = s.content_revision
                AND i.kind IN ('summary', 'classification')
              ORDER BY i.kind, i.created_at DESC, i.id DESC
            ) result
          ), '[]'::jsonb) AS insights
          FROM core.submissions s
          JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
            AND ($3::text[] IS NULL OR w.id = ANY($3))
        `, [scope.tenantId, id, workspaces])
        if (!raw) throw new WfError('submissions.not_found', 'The response was not found')
        const { workspaceId, revision, insights } = stored.parse(raw)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', workspaceId)
        if (submissionTag({ id, revision }) !== request.headers.get('if-match')) {
          throw new WfError('conflict.stale', 'The response changed')
        }
        return insights
      })
      return jsonResponse(insights, 200, { 'Cache-Control': 'no-store' })
    },
  }
}
