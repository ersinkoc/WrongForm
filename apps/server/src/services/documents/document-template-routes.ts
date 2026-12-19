import { v } from '@oxog/vld'
import {
  createDocumentTemplateSchema, documentSigningPolicySchema, documentTemplateDetailSchema, documentTemplateIdSchema, documentTemplateKindSchema, documentTemplateSummarySchema,
  documentTemplatesPageSchema, updateDocumentTemplateSchema,
} from '@wrongform/builder-core/query'
import type { DocumentTemplateSummary } from '@wrongform/builder-core/query'
import { can, newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { resolveDocumentDesigner } from './document-template.js'
import { readPdfSourceBytes, readPdfSourceRecord, resolvePdfOverlay } from './overlay-source.js'
import { resolveDocumentSigner } from './signing.js'

const collection = 'document-templates'
const collectionPath = '/api/v1/document-templates'
const itemPath = '/api/v1/document-templates/{id}'
const templateId: HttpParameter = { in: 'path', name: 'id', required: true, schema: documentTemplateIdSchema }
const templateStatus = v.enum(['active', 'archived'])
const summaryColumns = 't.id, t.name, t.kind, t.form_id AS "formId", t.current_version AS version'
const workspaceRow = v.strictObject({ workspaceId: v.string() })
const archiveDate = { archiveDate: v.date().nullable() }
const listedTemplate = documentTemplateSummarySchema.extend(archiveDate)
const visitedTemplate = documentTemplateDetailSchema.extend({
  ...archiveDate, archiveRevision: v.number().int().min(0), workspaceId: v.string().nullable(), sign: documentSigningPolicySchema.nullable(),
})
type TemplateKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>

function requireOrganizationPermission(scope: FormScope) {
  if (!can(scope.permissions, 'documents:manage')) throw new WfError('auth.forbidden', 'Document management permission is required in this organization')
}

async function requireTemplateForm(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, formId: string,
  kind: DocumentTemplateSummary['kind'], write: boolean) {
  const [record] = await tx.query(`
    SELECT f.workspace_id AS "workspaceId" FROM core.forms f
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL ${tx === authority || write ? 'FOR SHARE OF f, w' : ''}
  `, [scope.tenantId, formId])
  if (!record) throw new WfError('forms.not_found', 'The form was not found')
  const { workspaceId } = workspaceRow.parse(record)
  await requireTemplateWorkspace(tx, authority, scope, kind, workspaceId, write)
}

async function requireTemplateWorkspace(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope,
  kind: DocumentTemplateSummary['kind'], workspaceId: string, write: boolean) {
  if (kind === 'overlay') requireFormPermission(scope, 'forms:read', workspaceId)
  if (tx === authority) requireFormPermission(scope, 'documents:manage', workspaceId)
  else await requireFormWorkspace(authority, scope, 'documents:manage', workspaceId, write)
}

function tag(template: DocumentTemplateSummary, archiveRevision = 0) {
  const fields = [collection, template.id, template.version]
  return recordTag(archiveRevision === 0 ? fields : [...fields, archiveRevision])
}

export async function readManagedTemplate(tx: SqlExecutor, scope: FormScope, id: string, write = false, authority = tx) {
  if (write) {
    await tx.query(`SELECT id FROM core.document_templates
      WHERE tenant_id = $1 AND id = $2 AND kind IN ('designed','overlay') FOR UPDATE`, [scope.tenantId, id])
  }
  const [stored] = await tx.query(`
    SELECT ${summaryColumns}, v.definition, v.signing_policy AS sign, t.archived_at AS "archiveDate", t.archive_revision AS "archiveRevision", w.id AS "workspaceId"
    FROM core.document_templates t
    JOIN core.document_template_versions v ON v.tenant_id = t.tenant_id AND v.template_id = t.id AND v.version = t.current_version
    LEFT JOIN core.forms f ON f.tenant_id = t.tenant_id AND f.id = t.form_id AND f.deleted_at IS NULL
    LEFT JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE t.tenant_id = $1 AND t.id = $2 AND t.kind IN ('designed','overlay')
      AND (w.id IS NOT NULL OR (t.kind = 'designed' AND t.form_id IS NULL))
  `, [scope.tenantId, id])
  if (!stored) throw new WfError('documents.not_found', 'The document template was not found')
  const { workspaceId, archiveDate, archiveRevision, sign, ...template } = visitedTemplate.parse(stored)
  if (workspaceId) {
    await requireTemplateWorkspace(tx, authority, scope, template.kind, workspaceId, write)
  } else requireOrganizationPermission(scope)
  return { template: { ...template, ...(archiveDate && { archivedAt: archiveDate.toISOString() }), ...(sign && { sign }) }, archiveRevision }
}

async function setArchived(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, id: string, request: Request, archive: boolean) {
  const current = await readManagedTemplate(tx, scope, id, true, authority)
  const { template, archiveRevision } = current
  checkRevision(request, tag(template, archiveRevision))
  if (Boolean(template.archivedAt) === archive) return current
  const archivedAt = archive ? scope.now : null
  await tx.query(`UPDATE core.document_templates SET archived_at = $3, archive_revision = archive_revision + 1
    WHERE tenant_id = $1 AND id = $2`, [scope.tenantId, id, archivedAt])
  const updated = { ...template }
  if (archivedAt) updated.archivedAt = archivedAt.toISOString()
  else delete updated.archivedAt
  return { template: updated, archiveRevision: archiveRevision + 1 }
}

async function validatedDefinition(tx: SqlExecutor, kernel: TemplateKernel, tenantId: string, value: unknown) {
  const designer = await resolveDocumentDesigner(tx, kernel, tenantId)
  if (!designer) throw new WfError('plugin.unavailable', 'The PDF designer is unavailable')
  const result = designer.definitionSchema.safeParse(value)
  if (!result.success) throw new WfError('validation.document_template', 'The PDF template definition is invalid')
  if (designer.validatePublication?.(result.data) === false) {
    throw new WfError('validation.document_template', 'The PDF template contains an invalid expression')
  }
  designer.plan(result.data)
  return documentTemplateDetailSchema.shape.definition.parse(result.data)
}

async function validatedOverlayDefinition(tx: SqlExecutor, authority: SqlExecutor, kernel: TemplateKernel, storage: UploadStorageSelection | undefined,
  tenantId: string, formId: string | null, value: unknown, signal: AbortSignal) {
  if (!formId) throw new WfError('validation.document_template', 'Choose a form for the PDF overlay')
  const provider = await resolvePdfOverlay(authority, kernel, tenantId)
  if (!storage || !provider.validateSource) throw new WfError('plugin.unavailable', 'PDF overlay publication is unavailable')
  const result = provider.definitionSchema.safeParse(value)
  if (!result.success) throw new WfError('validation.document_template', 'The PDF overlay definition is invalid')
  const { baseFileId } = provider.plan(result.data)
  const file = await readPdfSourceRecord(tx, tenantId, formId, baseFileId)
  const bytes = await readPdfSourceBytes(storage, file, signal)
  const matches = await provider.validateSource(result.data, bytes, signal)
  if (!matches) throw new WfError('validation.document_template', 'The PDF overlay definition does not match its source')
  return documentTemplateDetailSchema.shape.definition.parse(result.data)
}

export function createDocumentTemplateRoutes(kernel: TemplateKernel, storage?: UploadStorageSelection,
  content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, content)
  const mutate = withFormScope(kernel, content)
  return [{
    path: collectionPath, method: 'get', operationId: 'listDocumentTemplates', summary: 'List PDF templates by layout type',
    authentication: 'required', parameters: [...paging, { in: 'query', name: 'formId', required: false, schema: formIdSchema },
      { in: 'query', name: 'status', required: false, schema: templateStatus },
      { in: 'query', name: 'kind', required: false, schema: documentTemplateKindSchema }],
    responses: { 200: { description: 'Document template page', schema: documentTemplatesPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, collection, documentTemplateIdSchema)
      const query = new URL(request.url).searchParams
      const formId = query.get('formId')
      const archived = templateStatus.parse(query.get('status') ?? 'active') === 'archived'
      const kind = documentTemplateKindSchema.parse(query.get('kind') ?? 'designed')
      const rows = await read(async (tx, scope, authority) => {
        if (kind === 'overlay') {
          if (!formId) throw new WfError('validation.document_template', 'Choose a form for the PDF overlay')
          await requireTemplateForm(tx, authority, scope, formId, kind, false)
        }
        const allowed = allowedFormWorkspaces(scope, 'documents:manage')
        const workspaces = tx === authority ? allowed : (await authority.query(`
          SELECT id FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text[] IS NULL OR id = ANY($2))
        `, [scope.tenantId, allowed])).map(row => v.string().parse(row.id))
        return tx.query(`
          SELECT ${summaryColumns}, t.archived_at AS "archiveDate"
          FROM core.document_templates t
          LEFT JOIN core.forms f ON f.tenant_id = t.tenant_id AND f.id = t.form_id AND f.deleted_at IS NULL
          LEFT JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          WHERE t.tenant_id = $1 AND t.kind = $7 AND (t.archived_at IS NOT NULL) = $6
            AND ((w.id IS NOT NULL AND ($2::text[] IS NULL OR w.id = ANY($2))) OR (t.form_id IS NULL AND $8))
            AND ($3::text IS NULL OR t.form_id = $3) AND ($4::text IS NULL OR t.id > $4)
          ORDER BY t.id LIMIT $5
        `, [scope.tenantId, workspaces, formId, after, limit + 1, archived, kind, allowed === null])
      })
      const items = rows.map(row => {
        const { archiveDate, ...template } = listedTemplate.parse(row)
        return { ...template, ...(archiveDate && { archivedAt: archiveDate.toISOString() }) }
      })
      return jsonResponse(page(collection, items, limit), 200, privateFileHeaders)
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createDocumentTemplate', summary: 'Publish an initial PDF template',
    authentication: 'required', parameters: [idempotencyKey], body: createDocumentTemplateSchema, maxBodyBytes: 1_048_576,
    responses: { 201: { description: 'Published document template', schema: documentTemplateDetailSchema, headers: etagHeader } },
  }, async ({ request }, input) => {
    const template = await mutate(async (tx, scope, authority) => {
      const { tenantId, actor } = scope
      const formId = input.formId ?? null
      const kind = input.kind ?? 'designed'
      if (kind === 'overlay' && !formId) throw new WfError('validation.document_template', 'Choose a form for the PDF overlay')
      if (formId) await requireTemplateForm(tx, authority, scope, formId, kind, true)
      else requireOrganizationPermission(scope)
      const definition = kind === 'overlay'
        ? await validatedOverlayDefinition(tx, authority, kernel, storage, tenantId, formId, input.definition, request.signal)
        : await validatedDefinition(authority, kernel, tenantId, input.definition)
      const { sign } = input
      const fingerprint = [formId, input.name, JSON.stringify(input.definition), ...(kind === 'overlay' ? [kind] : []),
        ...(sign ? [JSON.stringify(sign)] : [])]
      const summary = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'document_template.create' },
        request.headers.get('idempotency-key'), fingerprint, documentTemplateSummarySchema, async () => {
          if (sign) await resolveDocumentSigner(authority, kernel, tenantId, sign)
          const id = newId('dt')
          await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
            VALUES ($1,$2,$3,$4,$5,1)`, [id, tenantId, formId, input.name, kind])
          await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition, signing_policy)
            VALUES ($1,$2,1,$3,$4)`, [tenantId, id, definition, sign ?? null])
          return documentTemplateSummarySchema.parse({ id, formId, kind, name: input.name, version: 1 })
        })
      return { ...summary, definition, ...(sign && { sign }) }
    })
    return jsonResponse(template, 201, { ...privateFileHeaders, ETag: tag(template) })
  }), {
    path: itemPath, method: 'get', operationId: 'getDocumentTemplate', summary: 'Read the published PDF template',
    authentication: 'required', parameters: [templateId],
    responses: { 200: { description: 'Published document template', schema: documentTemplateDetailSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = documentTemplateIdSchema.parse(params.id)
      const { template, archiveRevision } = await read((tx, scope, authority) => readManagedTemplate(tx, scope, id, false, authority))
      return jsonResponse(template, 200, { ...privateFileHeaders, ETag: tag(template, archiveRevision) })
    },
  }, jsonBodyRoute({
    path: itemPath, method: 'patch', operationId: 'publishDocumentTemplateVersion', summary: 'Publish a new PDF template version',
    authentication: 'required', parameters: [templateId, ifMatch], body: updateDocumentTemplateSchema, maxBodyBytes: 1_048_576,
    responses: {
      200: { description: 'Published document template version', schema: documentTemplateDetailSchema, headers: etagHeader },
      409: { description: 'The current template version changed' },
    },
  }, async ({ request, params }, input) => {
    const id = documentTemplateIdSchema.parse(params.id)
    const { template, archiveRevision } = await mutate(async (tx, scope, authority) => {
      const { template: current, archiveRevision } = await readManagedTemplate(tx, scope, id, true, authority)
      checkRevision(request, tag(current, archiveRevision))
      if (current.archivedAt) throw new WfError('conflict.document_template_archived', 'Restore the template before publishing it')
      const definition = current.kind === 'overlay'
        ? await validatedOverlayDefinition(tx, authority, kernel, storage, scope.tenantId, current.formId, input.definition, request.signal)
        : await validatedDefinition(authority, kernel, scope.tenantId, input.definition)
      const { sign: previousSign, ...details } = current
      const sign = input.sign === undefined ? previousSign : input.sign
      if (input.sign) await resolveDocumentSigner(authority, kernel, scope.tenantId, input.sign)
      const next = documentTemplateDetailSchema.parse({ ...details, name: input.name, version: current.version + 1, definition, ...(sign && { sign }) })
      await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition, signing_policy)
        VALUES ($1,$2,$3,$4,$5)`, [scope.tenantId, id, next.version, definition, sign ?? null])
      await tx.query('UPDATE core.document_templates SET name = $3, current_version = $4 WHERE tenant_id = $1 AND id = $2',
        [scope.tenantId, id, next.name, next.version])
      return { template: next, archiveRevision }
    })
    return jsonResponse(template, 200, { ...privateFileHeaders, ETag: tag(template, archiveRevision) })
  }), {
    path: itemPath, method: 'delete', operationId: 'archiveDocumentTemplate', summary: 'Archive a PDF template',
    authentication: 'required', parameters: [templateId, ifMatch], responses: { 204: { description: 'Template archived', headers: etagHeader } },
    async handler({ request, params }) {
      const id = documentTemplateIdSchema.parse(params.id)
      const { template, archiveRevision } = await mutate((tx, scope, authority) => setArchived(tx, authority, scope, id, request, true))
      return new Response(null, { status: 204, headers: { ...privateFileHeaders, ETag: tag(template, archiveRevision) } })
    },
  }, {
    path: `${itemPath}/restore`, method: 'post', operationId: 'restoreDocumentTemplate', summary: 'Restore an archived PDF template',
    authentication: 'required', parameters: [templateId, ifMatch],
    responses: { 200: { description: 'Template restored', schema: documentTemplateDetailSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = documentTemplateIdSchema.parse(params.id)
      const { template, archiveRevision } = await mutate((tx, scope, authority) => setArchived(tx, authority, scope, id, request, false))
      return jsonResponse(template, 200, { ...privateFileHeaders, ETag: tag(template, archiveRevision) })
    },
  }]
}
