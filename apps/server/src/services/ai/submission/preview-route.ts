import { submissionIdSchema } from '@wrongform/builder-core/query'
import { submissionAnalysisPreviewRequestSchema, submissionAnalysisPreviewSchema } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../../http/json.js'
import type { HttpRoute } from '../../../http/route.js'
import { ifMatch } from '../../tenancy/record-revision.js'
import { createSubmissionAnalysis } from './analysis.js'

const previewTimeout = 240_000

export function createSubmissionAnalysisPreviewRoute(...dependencies: Parameters<typeof createSubmissionAnalysis>): HttpRoute {
  const analyze = createSubmissionAnalysis(...dependencies)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/ai/preview', method: 'post', operationId: 'previewSubmissionAnalysis',
    summary: 'Preview an AI analysis of the current response revision', authentication: 'required',
    body: submissionAnalysisPreviewRequestSchema, maxBodyBytes: 4_096,
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'response-analysis-preview', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    responses: { 200: { description: 'Validated analysis preview', schema: submissionAnalysisPreviewSchema } },
  }, async ({ request, params }, body) => {
    const submissionId = submissionIdSchema.parse(params.id)
    const etag = request.headers.get('if-match') ?? ''
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(previewTimeout)])
    const result = await analyze({ ...body, submissionId, etag }, signal)
    return jsonResponse(submissionAnalysisPreviewSchema.parse(result), 200, { 'Cache-Control': 'no-store' })
  })
}
