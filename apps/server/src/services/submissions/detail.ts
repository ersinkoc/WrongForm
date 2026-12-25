import { v } from '@oxog/vld'
import { appendAudit, can, formValuesSchema, migrateSchema, shufflesForm, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formVersionDetailSchema } from '../../api/schemas/form-publication.js'
import {
  submissionAttachmentSchema, submissionDetailSchema, submissionEventIdSchema, submissionEventSchema, submissionIdSchema,
} from '../../api/schemas/submissions.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { readPaymentSnapshot } from '../payments/payment-snapshot.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { etagHeader } from '../tenancy/record-revision.js'
import { submissionRevisionSchema, submissionTag } from './metadata.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { partitionResponseValues, redactResponseValues } from './sensitive.js'
import { hasSensitiveSubmissionFiles, visibleSubmissionFileIds } from './submission-files.js'
import { serializeSubmissionSummary, submissionSummaryColumns, submissionSummaryRow } from './submission-record.js'

const stored = submissionSummaryRow.extend({
  values: formValuesSchema, storedMeta: submissionDetailSchema.shape.meta,
  formSchema: v.unknown(), revision: submissionRevisionSchema, pluginLock: formVersionDetailSchema.shape.pluginLock,
  workspaceId: workspaceIdSchema, encryptedValues: v.instanceof(Uint8Array).nullable(), keyVersion: v.number().int().positive().nullable(),
  sessionId: v.string().nullable(),
})
const eventRow = submissionEventSchema.extend({ createdAt: v.date() })
type ResponseReader = Pick<ReturnType<typeof createProtectedResponseValues>, 'open'>

async function listEvents(tx: SqlExecutor, tenantId: string, id: string, collection: string, limit: number, after: string | null,
  allowedFiles: ReadonlySet<string> | undefined) {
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
    const hideFile = allowedFiles !== undefined && event.type === 'file_rejected' &&
      (typeof event.data.fileId !== 'string' || !allowedFiles.has(event.data.fileId))
    return submissionEventSchema.parse({ ...event, ...(hideFile && { data: {} }), createdAt: createdAt.toISOString() })
  }), limit)
}

export async function loadSubmissionDetail(tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, id: string,
  includePrivate = true) {
  await setSubmissionQueryTimeout(tx)
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [raw] = await tx.query(`
    SELECT ${submissionSummaryColumns(includePrivate)}, s.revision::text AS revision, s."values", CASE WHEN $4::boolean THEN s.meta ELSE '{}'::jsonb END AS "storedMeta",
      fv.schema AS "formSchema", fv.plugin_lock AS "pluginLock", w.id AS "workspaceId",
      CASE WHEN $4::boolean THEN s.encrypted_values END AS "encryptedValues", s.key_version AS "keyVersion", s.session_id AS "sessionId"
    FROM core.submissions s
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
  `, [scope.tenantId, id, workspaces, includePrivate])
  if (!raw) throw new WfError('submissions.not_found', 'The response was not found')

  const { formSchema, ...row } = stored.parse(raw)
  if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', row.workspaceId)
  const schema = migrateSchema(formSchema)
  if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  return { row, schema }
}

export function createSubmissionDetailRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>, reader?: ResponseReader,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}', method: 'get', operationId: 'getSubmission', summary: 'Read a response and its original publication',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ...paging],
    responses: { 200: { description: 'Response, files and event page', schema: submissionDetailSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const collection = `submission-events/${id}`
      const { limit, after } = pagination(request, collection, submissionEventIdSchema)
      const response = await withScope(async (tx, scope, authority) => {
        const { row, schema } = await loadSubmissionDetail(tx, scope, authority, id)
        const { values, encryptedValues, keyVersion, workspaceId, storedMeta, pluginLock, revision, sessionId, ...summary } = row
        const sensitiveAllowed = can(scope.permissions, 'submissions:read_sensitive', { workspaceId })
        const sensitiveFields = Object.values(schema.data.nodes).filter(node => node.kind === 'field').filter(node => node.sensitive)
        const sensitiveEmail = sensitiveFields.some(node => node.type === 'core-fields/email')
        const protectedStorage = encryptedValues !== null || keyVersion !== null
        const partition = protectedStorage || sensitiveFields.length > 0 ? partitionResponseValues(schema.data, values) : undefined
        let visibleValues = values
        if (sensitiveAllowed) {
          if (protectedStorage) {
            if (!reader) throw new WfError('encryption.key_unavailable', 'The response key store is unavailable')
            visibleValues = await reader.open(authority, { tenantId: scope.tenantId, submissionId: id }, schema.data,
              { values, encryptedValues, keyVersion })
          }
          if (protectedStorage || (partition && Object.keys(partition.sensitive).length > 0) || (sensitiveEmail && summary.respondentEmail !== null)) {
            await appendAudit(authority, {
              tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'submission.sensitive_read',
              subject: { type: 'submission', id }, data: {}, occurredAt: scope.now.toISOString(),
            })
          }
        }
        const files = await tx.query(`
          SELECT f.id AS "fileId", f.name, f.mime, f.size::float8 AS size, f.status FROM core.files f
          WHERE f.tenant_id = $1 AND f.owner_type = 'submission' AND f.owner_id = $2
            AND f.status IN ('clean', 'quarantined', 'rejected')
          ORDER BY f.created_at, f.id
        `, [scope.tenantId, id])
        const allowedFiles = !sensitiveAllowed && hasSensitiveSubmissionFiles(schema.data)
          ? visibleSubmissionFileIds(schema.data, partition?.plain ?? values) : undefined
        const attachments = files.map(file => submissionAttachmentSchema.parse(file))
          .filter(file => allowedFiles === undefined || allowedFiles.has(file.fileId))
        const events = await listEvents(tx, scope.tenantId, id, collection, limit, after, allowedFiles)
        const payment = await readPaymentSnapshot(tx, scope.tenantId, summary.formId, id)
        return {
          ...serializeSubmissionSummary(summary), revision, meta: storedMeta, files: attachments,
          values: sensitiveAllowed || !partition ? visibleValues : redactResponseValues(schema.data, partition.plain, values, protectedStorage),
          sensitiveValuesHidden: !sensitiveAllowed && sensitiveFields.length > 0,
          respondentEmail: sensitiveEmail && !sensitiveAllowed ? null : summary.respondentEmail,
          publication: { id: summary.versionId, version: summary.version, schema: schema.data, pluginLock },
          events: events.items, nextEventCursor: events.nextCursor, ...(payment && { payment }),
          ...(sessionId !== null && shufflesForm(schema.data) && { shuffleSeed: sessionId }),
        }
      })
      const { revision, ...representation } = response
      return jsonResponse(submissionDetailSchema.parse(representation), 200, { 'Cache-Control': 'no-store', ETag: submissionTag({ id, revision }) })
    },
  }
}
