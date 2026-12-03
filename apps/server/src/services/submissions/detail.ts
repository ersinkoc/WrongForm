import { v } from '@oxog/vld'
import { migrateSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formVersionDetailSchema } from '../../api/schemas/form-publication.js'
import {
  submissionAttachmentSchema, submissionDetailSchema, submissionEventIdSchema, submissionEventSchema, submissionIdSchema,
} from '../../api/schemas/submissions.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { etagHeader } from '../tenancy/record-revision.js'
import { submissionRevisionSchema, submissionTag } from './metadata.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { serializeSubmissionSummary, submissionSummaryColumns, submissionSummaryRow } from './submission-record.js'

const stored = submissionSummaryRow.extend({
  values: submissionDetailSchema.shape.values, storedMeta: submissionDetailSchema.shape.meta,
  formSchema: v.unknown(), revision: submissionRevisionSchema, pluginLock: formVersionDetailSchema.shape.pluginLock,
})
const eventRow = submissionEventSchema.extend({ createdAt: v.date() })

async function listEvents(tx: SqlExecutor, tenantId: string, id: string, collection: string, limit: number, after: string | null) {
  const events = await tx.query(`
    SELECT e.id, e.type, e.actor, e.data, e.created_at AS "createdAt"
    FROM core.submission_events e
    WHERE e.tenant_id = $1 AND e.submission_id = $2 AND (
      $3::text IS NULL OR (e.created_at, e.id) < (
        SELECT anchor.created_at, anchor.id FROM core.submission_events anchor
        WHERE anchor.tenant_id = $1 AND anchor.submission_id = $2 AND anchor.id = $3
      )
    )
    ORDER BY e.created_at DESC, e.id DESC LIMIT $4
  `, [tenantId, id, after, limit + 1])
  return page(collection, events.map(raw => {
    const { createdAt, ...event } = eventRow.parse(raw)
    return submissionEventSchema.parse({ ...event, createdAt: createdAt.toISOString() })
  }), limit)
}

export function createSubmissionDetailRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/submissions/{id}', method: 'get', operationId: 'getSubmission', summary: 'Read a response and its original publication',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ...paging],
    responses: { 200: { description: 'Response, files and event page', schema: submissionDetailSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const collection = `submission-events/${id}`
      const { limit, after } = pagination(request, collection, submissionEventIdSchema)
      const response = await withScope(async (tx, scope) => {
        await setSubmissionQueryTimeout(tx)
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [raw] = await tx.query(`
          SELECT ${submissionSummaryColumns}, s.revision::text AS revision, s."values", s.meta AS "storedMeta",
            fv.schema AS "formSchema", fv.plugin_lock AS "pluginLock"
          FROM core.submissions s
          JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
          WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
        `, [scope.tenantId, id, workspaces])
        if (!raw) throw new WfError('submissions.not_found', 'The response was not found')
        const { values, storedMeta, formSchema, pluginLock, revision, ...summary } = stored.parse(raw)
        const schema = migrateSchema(formSchema)
        if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
        const files = await tx.query(`
          SELECT f.id AS "fileId", f.name, f.mime, f.size::float8 AS size, f.status FROM core.files f
          WHERE f.tenant_id = $1 AND f.owner_type = 'submission' AND f.owner_id = $2
            AND f.status IN ('clean', 'quarantined', 'rejected')
          ORDER BY f.created_at, f.id
        `, [scope.tenantId, id])
        const events = await listEvents(tx, scope.tenantId, id, collection, limit, after)
        return {
          ...serializeSubmissionSummary(summary), revision, values, meta: storedMeta, files: files.map(file => submissionAttachmentSchema.parse(file)),
          publication: { id: summary.versionId, version: summary.version, schema: schema.data, pluginLock },
          events: events.items, nextEventCursor: events.nextCursor,
        }
      })
      const { revision, ...representation } = response
      return jsonResponse(submissionDetailSchema.parse(representation), 200, { 'Cache-Control': 'no-store', ETag: submissionTag({ id, revision }) })
    },
  }
}
