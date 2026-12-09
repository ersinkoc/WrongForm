import { submissionIdSchema } from '@wrongform/builder-core/query'
import { submissionDocumentInsightQuerySchema, submissionDocumentInsightSchema, WfError } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { jsonResponse } from '../../../http/json.js'
import type { HttpRoute } from '../../../http/route.js'
import { withFormReadScope } from '../../forms/form-access.js'
import { ifMatch } from '../../tenancy/record-revision.js'
import { readSubmissionAnalysisInput } from './analysis.js'

export function createSubmissionExtractionInsightRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'registries'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}/ai/extraction', method: 'get', operationId: 'getSubmissionDocumentInsight',
    summary: 'Read the automatic suggestion for a current response attachment', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema },
      { in: 'query', name: 'name', required: true, schema: submissionDocumentInsightQuerySchema.shape.name },
      { in: 'query', name: 'fileId', required: true, schema: submissionDocumentInsightQuerySchema.shape.fileId }, ifMatch],
    responses: { 200: { description: 'Current document extraction suggestion', schema: submissionDocumentInsightSchema } },
    async handler({ request, params }) {
      const submissionId = submissionIdSchema.parse(params.id)
      const search = new URL(request.url).searchParams
      const { name, fileId } = submissionDocumentInsightQuerySchema.parse({ name: search.get('name'), fileId: search.get('fileId') })
      const etag = request.headers.get('if-match') ?? ''
      const found = await withScope(async (tx, scope, authority) => {
        const analysis = await readSubmissionAnalysisInput(tx, scope, kernel, { submissionId, etag, kind: 'extract', name, fileId }, authority)
        if (analysis.kind !== 'extract') throw new WfError('validation.ai_request', 'Select a published extraction plan')
        const { tenantId, revision } = analysis.snapshot
        const [row] = await tx.query(`
          SELECT jsonb_build_object('kind', i.kind, 'data', i.data) AS suggestion
          FROM core.submission_insights i
          JOIN core.submissions s ON s.tenant_id = i.tenant_id AND s.id = i.submission_id
            AND s.content_revision = i.content_revision AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
          JOIN core.files f ON f.tenant_id = i.tenant_id AND f.id = i.source_file_id
            AND f.owner_type = 'submission' AND f.owner_id = s.id AND f.status = 'clean' AND f.sha256 = $6
            AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())
          WHERE i.tenant_id = $1 AND i.submission_id = $2 AND s.revision = $3::bigint
            AND i.kind = 'extract' AND i.source_file_id = $4 AND i.data->>'name' = $5 AND i.source_sha256 = f.sha256
          ORDER BY i.created_at DESC, i.id DESC LIMIT 1
        `, [tenantId, submissionId, revision, fileId, name, analysis.file.sha256])
        return submissionDocumentInsightSchema.parse(row?.suggestion ?? null)
      })
      return jsonResponse(found, 200, { 'Cache-Control': 'no-store' })
    },
  }
}
