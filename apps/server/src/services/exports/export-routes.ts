import { v } from '@oxog/vld'
import {
  exportFormats, exportIdSchema, responseExportAcceptedSchema, responseExportLinkSchema, responseExportRequestSchema, responseExportSchema, responseExportsPageSchema,
} from '@wrongform/builder-core/query'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { fileLinkSchema, privateFileHeaders, signedFileParameters } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { enqueueResponseExport, planResponseExport } from './export-request.js'
import { activeExportTransformers } from '../scripts/export-row-transformer.js'

const formPath = '/api/v1/forms/{id}/exports'
const jobPath = '/api/v1/exports/{id}'
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const exportParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: exportIdSchema }
const tenantParameter: HttpParameter = { in: 'query', name: 'tenant', required: false, schema: tenantIdSchema }
const downloadResponses = {
  200: { description: 'Export file bytes', contentType: 'application/octet-stream' },
  206: { description: 'A byte range of the export file', contentType: 'application/octet-stream' },
} satisfies HttpRoute['responses']
const exportDates = { createdAt: v.date(), completedAt: v.date().nullable(), expiresAt: v.date().nullable() }
const exportRow = responseExportSchema.extend(exportDates)
const readyFile = fileLinkSchema.extend({
  fileId: respondentFileIdSchema, expiresAt: v.date(), size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const exportColumns = `e.id, e.form_id AS "formId", e.format, e.status,
  e.processed_count::float8 AS "processedCount", e.row_count::float8 AS "rowCount", e.failure_code AS "failureCode",
  e.created_at AS "createdAt", e.completed_at AS "completedAt", f.expires_at AS "expiresAt"`
const joinedFile = `LEFT JOIN core.files f ON f.tenant_id = e.tenant_id AND f.id = e.file_id
  AND f.owner_type = 'export' AND f.owner_id = e.id`

interface ExportRouteOptions {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection | undefined
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}

function readExport(raw: unknown) {
  const { createdAt, completedAt, expiresAt, ...record } = exportRow.parse(raw)
  return responseExportSchema.parse({ ...record, createdAt: createdAt.toISOString(),
    completedAt: completedAt?.toISOString() ?? null, expiresAt: expiresAt?.toISOString() ?? null })
}

async function authorizedForm(tx: SqlExecutor, scope: FormScope, formId: string, authority: SqlExecutor, lock = false) {
  const form = await loadForm(tx, scope, formId, 'submissions:read', false, authority)
  if (tx === authority) requireFormPermission(scope, 'submissions:export', form.workspaceId)
  else await requireFormWorkspace(authority, scope, 'submissions:export', form.workspaceId, lock)
  return form
}

async function ownedExport(tx: SqlExecutor, scope: FormScope, id: string, authority: SqlExecutor) {
  const [record] = await tx.query(`SELECT ${exportColumns} FROM core.exports e ${joinedFile}
    WHERE e.tenant_id = $1 AND e.id = $2 AND e.requested_by = $3 AND e.requested_by_kind = $4`,
  [scope.tenantId, id, scope.actor.id, scope.actor.kind])
  if (!record) throw new WfError('exports.not_found', 'The export was not found')
  const job = readExport(record)
  await authorizedForm(tx, scope, job.formId, authority)
  return job
}

function jobAddress(id: string) { return `/api/v1/exports/${id}` }

export function createResponseExportRoutes({ kernel, storage, masterKey, publicUrl, content }: ExportRouteOptions): readonly HttpRoute[] {
  const withReadScope = withFormReadScope(kernel, content)
  const withWriteScope = withFormScope(kernel, content)
  const signedFiles = createSignedFileUrls(masterKey, publicUrl)

  async function getFile(id: string, expectedTenant: string | null = null) {
    return withReadScope(async (tx, scope, authority) => {
      if (expectedTenant !== null && expectedTenant !== scope.tenantId) return unavailableFile()
      const job = await ownedExport(tx, scope, id, authority)
      if (job.status !== 'ready' || !storage) return unavailableFile()
      const [row] = await tx.query(`
        SELECT f.id AS "fileId", f.adapter, f.storage_key AS "storageKey", f.name, f.mime,
          f.size::float8 AS size, f.sha256, f.expires_at AS "expiresAt"
        FROM core.exports e JOIN core.files f ON f.tenant_id = e.tenant_id AND f.id = e.file_id
          AND f.owner_type = 'export' AND f.owner_id = e.id
        WHERE e.tenant_id = $1 AND e.id = $2 AND e.requested_by = $3 AND e.requested_by_kind = $4
          AND e.status = 'ready' AND f.status = 'clean' AND f.sha256 IS NOT NULL AND f.expires_at > $5
      `, [scope.tenantId, id, scope.actor.id, scope.actor.kind, scope.now])
      if (!row) return unavailableFile()
      const file = readyFile.parse(row)
      const driver = uploadStorageFor(storage, file.adapter)?.driver
      if (!driver) return unavailableFile()
      const mime = job.format === 'csv' && file.mime === 'text/csv' ? 'text/csv; charset=utf-8' : file.mime
      return { file: { ...file, mime }, driver, now: scope.now, tenantId: scope.tenantId }
    })
  }
  const contentRoute = {
    path: `${jobPath}/content`, authentication: 'required', parameters: [exportParameter, tenantParameter],
    async handler({ request, params }: HttpRequest) {
      const id = exportIdSchema.parse(params.id)
      const expectedTenant = new URL(request.url).searchParams.get('tenant')
      const { tenantId, file, driver } = await getFile(id, expectedTenant)
      return privateFileResponse(request, driver, file, { tenantId, fileId: file.fileId, disposition: 'attachment' })
    },
  } satisfies Pick<HttpRoute, 'path' | 'authentication' | 'parameters' | 'handler'>
  return [jsonBodyRoute({
    path: formPath, method: 'post', operationId: 'createResponseExport', summary: 'Queue an export of selected form responses',
    authentication: 'required', parameters: [formParameter, idempotencyKey], body: responseExportRequestSchema, maxBodyBytes: 65_536,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'response-export-create', subject: `${tenantId}:${actor.kind}:${actor.id}`, limit: 12, windowMs: 600_000 } : null,
    responses: {
      202: { description: 'Queued export', schema: responseExportAcceptedSchema, headers: { Location: v.string() } },
      429: { description: 'Manual export request budget exhausted', headers: { 'Retry-After': v.string() } },
    },
  }, async ({ request, params }, { format, transformer, ...query }) => {
    const formId = formIdSchema.parse(params.id)
    const result = await withWriteScope(async (tx, scope, authority) => {
      const { tenantId, actor, locale, now } = scope
      const form = await authorizedForm(tx, scope, formId, authority, true)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'export.create' }, request.headers.get('idempotency-key'),
        [formId, canonicalJsonHash({ format, query, ...(transformer && { transformer }) })], responseExportAcceptedSchema, async () => {
          const plan = await planResponseExport(tx, kernel, tenantId, form, locale, format, query, storage !== undefined, transformer, authority)
          return enqueueResponseExport(tx, plan, { actor, locale, now })
        })
    })
    return jsonResponse(result, 202, { ...privateFileHeaders, Location: jobAddress(result.id) })
  }), {
    path: formPath, method: 'get', operationId: 'listFormResponseExports', summary: 'List the requester’s form export history and formats',
    authentication: 'required', parameters: [formParameter, ...paging],
    responses: { 200: { description: 'Response export history', schema: responseExportsPageSchema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const collection = `exports/${formId}`
      const { limit, after } = pagination(request, collection, exportIdSchema)
      const result = await withReadScope(async (tx, scope, authority) => {
        const form = await authorizedForm(tx, scope, formId, authority)
        const { tenantId, actor } = scope
        const installations = storage && form.currentVersionId ? await effectivePluginInstallations(authority, tenantId) : undefined
        const installed = installations && installations.get('exports-core')
        const formats = installed && kernel.isCurrentPlugin?.('exports-core', installed.candidate)
          ? exportFormats.filter(format => kernel.registries.exports.get(`exports-core/${format}`)) : []
        const rows = await tx.query(`
          SELECT ${exportColumns} FROM core.exports e ${joinedFile}
          WHERE e.tenant_id = $1 AND e.form_id = $2 AND e.requested_by = $3 AND e.requested_by_kind = $4
            AND ($5::text IS NULL OR (e.created_at,e.id) < (SELECT p.created_at,p.id FROM core.exports p
              WHERE p.tenant_id = $1 AND p.form_id = $2 AND p.requested_by = $3 AND p.requested_by_kind = $4 AND p.id = $5))
          ORDER BY e.created_at DESC, e.id DESC LIMIT $6
        `, [tenantId, formId, actor.id, actor.kind, after, limit + 1])
        const transformers = formats.length ? await activeExportTransformers(tx, tenantId) : []
        return { ...page(collection, rows.map(readExport), limit), formats, ...(transformers.length > 0 && { transformers }) }
      })
      return jsonResponse(responseExportsPageSchema.parse(result), 200, privateFileHeaders)
    },
  }, {
    path: jobPath, method: 'get', operationId: 'getResponseExport', summary: 'Read the requester’s export status',
    authentication: 'required', parameters: [exportParameter],
    responses: { 200: { description: 'Response export status', schema: responseExportSchema } },
    async handler({ params }) {
      const id = exportIdSchema.parse(params.id)
      return jsonResponse(await withReadScope((tx, scope, authority) => ownedExport(tx, scope, id, authority)), 200, privateFileHeaders)
    },
  }, {
    path: `${jobPath}/url`, method: 'get', operationId: 'getResponseExportLink', summary: 'Issue a private link to a completed export',
    authentication: 'required', parameters: [exportParameter], responses: { 200: { description: 'Short-lived export link', schema: responseExportLinkSchema } },
    async handler({ params }) {
      const id = exportIdSchema.parse(params.id)
      const { file, now, tenantId } = await getFile(id)
      const grant = signedFiles.issue({ tenantId, fileId: file.fileId, disposition: 'attachment' }, now)
      const expiresAt = new Date(Math.min(file.expiresAt.getTime(), Date.parse(grant.expiresAt))).toISOString()
      return jsonResponse(responseExportLinkSchema.parse({ url: `${jobAddress(id)}/download${new URL(grant.url).search}`, expiresAt }), 200, privateFileHeaders)
    },
  }, {
    path: `${jobPath}/download`, method: 'get', operationId: 'downloadResponseExport', summary: 'Download the requester’s private export file',
    authentication: 'required', parameters: [exportParameter, ...signedFileParameters(false)],
    responses: downloadResponses,
    async handler({ request, params }) {
      const id = exportIdSchema.parse(params.id)
      const { searchParams } = new URL(request.url)
      const [expires, extraExpires] = searchParams.getAll('exp')
      const [signature, extraSignature] = searchParams.getAll('sig')
      if (!expires || !signature || extraExpires !== undefined || extraSignature !== undefined) return unavailableFile()
      const { tenantId, now, file, driver } = await getFile(id)
      const grant = signedFiles.verify(file.fileId, expires, signature, now)
      if (grant?.tenantId !== tenantId || grant.disposition !== 'attachment') return unavailableFile()
      return privateFileResponse(request, driver, file, grant)
    },
  }, {
    ...contentRoute, method: 'get', operationId: 'getResponseExportContent', summary: 'Stream the requester’s ready export file',
    responses: downloadResponses,
  }, {
    ...contentRoute, method: 'head', operationId: 'headResponseExportContent', summary: 'Check the requester’s ready export file',
    responses: { 200: { description: 'Export file metadata' } },
  }]
}
