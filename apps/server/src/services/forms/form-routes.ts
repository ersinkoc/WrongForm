import { v } from '@oxog/vld'
import { can, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import {
  createFormSchema, duplicateFormSchema, formIdSchema, formListRecordSchema, formMetadataSchema, formStatusSchema, formsPageSchema, formWorkspaceOptionSchema,
  formWorkspaceOptionsSchema, readableFormWorkspaceSchema, readableFormWorkspacesSchema, updateFormSchema,
} from '../../api/schemas/forms.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { formThemeOptionSchema, formThemeOptionsPageSchema, selectedFormThemeSchema, themeIdSchema } from '../../api/schemas/themes.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { createAiGenerationDraft } from '../ai/builder-generation.js'
import { linkDigitizedForm, readDigitizeProposalForCreation } from '../ai/digitize/jobs.js'
import { initializeAiDraft } from '../drafts/draft-service.js'
import { loadDraft } from '../drafts/draft-history.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { blocksManualRemoval, legalHoldConflict } from '../legal-hold/removal.js'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from './form-access.js'
import { formColumns, formTag, insertForm, insertNamedDraft, loadForm, readForm, updateForm } from './form-records.js'
import { prepareFormWorkspace } from './form-workspace.js'

const collectionPath = '/api/v1/forms'
const workspacesCollection = 'form-workspaces'
const readableWorkspacesCollection = 'readable-form-workspaces'
const formPath = '/api/v1/forms/{id}'
const formId: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const filters: readonly HttpParameter[] = [
  ...paging,
  { in: 'query', name: 'workspaceId', required: false, schema: workspaceIdSchema },
  { in: 'query', name: 'status', required: false, schema: formStatusSchema },
  { in: 'query', name: 'q', required: false, schema: v.string().max(200).refine(text => !text.includes('\0'), 'Invalid search text.') },
]
const noStore = { 'Cache-Control': 'no-store' }

type FormKernel = TenantManagementKernel & Pick<WrongformKernel, 'hooks' | 'registries' | 'enabledTenantPlugins'>

export function createFormList(kernel: TenantManagementKernel, router?: Pick<TenantContentRouter, 'read'>) {
  const read = withFormReadScope(kernel, router)
  return async (request: Request) => {
    const { limit, after } = pagination(request, 'forms', formIdSchema)
    const { searchParams } = new URL(request.url)
    const workspaceId = searchParams.get('workspaceId')
    const status = searchParams.get('status')
    const query = searchParams.get('q')?.trim() || null
    const rows = await read(async (tx, scope, authority) => {
      if (workspaceId !== null) {
        if (tx === authority) requireFormPermission(scope, 'forms:read', workspaceId)
        else await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
      }
      const pageRows = await tx.query(`
        SELECT ${formColumns}, v.version AS "currentVersion" FROM core.forms f
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        LEFT JOIN core.form_versions v ON v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.id = f.current_version_id
        WHERE f.tenant_id = $1 AND f.deleted_at IS NULL
          AND ($2::text[] IS NULL OR f.workspace_id = ANY($2))
          AND ($3::text IS NULL OR f.workspace_id = $3)
          AND ($4::text IS NULL OR f.status = $4)
          AND ($5::text IS NULL OR strpos(lower(f.title), lower($5)) > 0 OR strpos(f.slug, lower($5)) > 0)
          AND ($6::text IS NULL OR f.id > $6)
        ORDER BY f.id LIMIT $7
      `, [scope.tenantId, allowedFormWorkspaces(scope, 'forms:read'), workspaceId, status, query, after, limit + 1])
      if (workspaceId !== null && pageRows.length === 0 && tx === authority) await requireFormWorkspace(tx, scope, 'forms:read', workspaceId)
      return pageRows
    })
    const forms = rows.map(({ currentVersion, ...row }) => formListRecordSchema.parse({ ...readForm(row), currentVersion }))
    return page('forms', forms, limit)
  }
}

export function createFormRoutes(kernel: FormKernel, router?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const write = withFormScope(kernel, router)
  const read = withFormReadScope(kernel, router)
  const listForms = createFormList(kernel, router)
  return [{
    path: collectionPath, method: 'get', operationId: 'listForms', summary: 'List readable forms',
    authentication: 'required', parameters: filters, responses: { 200: { description: 'Forms page', schema: formsPageSchema } },
    async handler({ request }) {
      return jsonResponse(await listForms(request), 200, noStore)
    },
  }, {
    path: `${collectionPath}/workspace-options`, method: 'get', operationId: 'listFormWorkspaceOptions', summary: 'List locations for form creation',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Workspace options page', schema: formWorkspaceOptionsSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, workspacesCollection, workspaceIdSchema)
      const rows = await withScope((tx, scope) => tx.query(`
        SELECT id, name FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL
          AND ($2::text[] IS NULL OR id = ANY($2)) AND ($3::text IS NULL OR id > $3)
        ORDER BY id LIMIT $4
      `, [scope.tenantId, allowedFormWorkspaces(scope, 'forms:create'), after, limit + 1]))
      const options = rows.map(row => formWorkspaceOptionSchema.parse(row))
      return jsonResponse(page(workspacesCollection, options, limit), 200, noStore)
    },
  }, {
    path: `${collectionPath}/readable-workspaces`, method: 'get', operationId: 'listReadableFormWorkspaces', summary: 'List locations with readable forms',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Readable workspace page', schema: readableFormWorkspacesSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, readableWorkspacesCollection, workspaceIdSchema)
      const rows = await withScope((tx, scope) => tx.query(`
        SELECT w.id, w.name, p.id AS "parentId" FROM core.workspaces w
        LEFT JOIN core.workspaces p ON p.tenant_id = w.tenant_id AND p.id = w.parent_id AND p.archived_at IS NULL
          AND ($2::text[] IS NULL OR p.id = ANY($2))
        WHERE w.tenant_id = $1 AND w.archived_at IS NULL AND ($2::text[] IS NULL OR w.id = ANY($2))
          AND ($3::text IS NULL OR w.id > $3) ORDER BY w.id LIMIT $4
      `, [scope.tenantId, allowedFormWorkspaces(scope, 'forms:read'), after, limit + 1]))
      return jsonResponse(page(readableWorkspacesCollection, rows.map(row => readableFormWorkspaceSchema.parse(row)), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createForm', summary: 'Create a form and its initial draft',
    authentication: 'required', parameters: [idempotencyKey], body: createFormSchema, maxBodyBytes: 1_048_576,
    responses: { 201: { description: 'Form created', schema: formMetadataSchema, headers: etagHeader }, 402: { description: 'Organization form limit reached' } },
  }, async ({ request }, input) => {
    const form = await write(async (tx, scope, authority) => {
      await prepareFormWorkspace(tx, authority, scope, 'forms:create', input.workspaceId)
      const from = input.from
      if (from && ('aiProposal' in from || 'digitizeJobId' in from) && !can(scope.permissions, 'ai:use')) {
        throw new WfError('auth.forbidden', 'AI permission is required in this organization')
      }
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.create' },
        request.headers.get('idempotency-key'), [input.title, input.workspaceId, JSON.stringify(input.from ?? null)], formMetadataSchema, async () => {
          let created
          if (from && ('aiProposal' in from || 'digitizeJobId' in from)) {
            const job = 'digitizeJobId' in from ? await readDigitizeProposalForCreation(tx, scope, input.workspaceId, from.digitizeJobId) : undefined
            if (job?.appliedFormId) {
              const existing = await loadForm(tx, scope, job.appliedFormId, 'forms:create')
              if (existing.workspaceId !== input.workspaceId) throw new WfError('conflict.stale', 'The digitized form workspace has changed')
              return existing
            }
            const proposal = 'aiProposal' in from ? from.aiProposal : job?.proposal
            if (!proposal) throw new WfError('ai.not_found', 'The digitization proposal was not found')
            const { base, transaction } = proposal
            const schema = createAiGenerationDraft(base.locale, base.mode, base.pageId)
            const form = await insertNamedDraft(tx, scope, input, schema, authority)
            await initializeAiDraft(kernel, tx, scope, form.id, { schema, rev: 0, workspaceId: form.workspaceId, title: form.title }, transaction, authority)
            if ('digitizeJobId' in from) await linkDigitizedForm(tx, scope, { id: from.digitizeJobId, formId: form.id })
            created = await loadForm(tx, scope, form.id, 'forms:create')
          } else created = await insertForm(tx, scope, input, from, authority)
          await tx.emit('form.created', { title: created.title, workspaceId: created.workspaceId }, { subject: { type: 'form', id: created.id } })
          return created
        })
    })
    return jsonResponse(form, 201, { ...noStore, ETag: formTag(form) })
  }), jsonBodyRoute({
    path: `${formPath}/duplicate`, method: 'post', operationId: 'duplicateForm', summary: 'Copy an existing draft into a new form',
    authentication: 'required', parameters: [formId, idempotencyKey], body: duplicateFormSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Form copied', schema: formMetadataSchema, headers: etagHeader }, 402: { description: 'Organization form limit reached' } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const form = await write(async (tx, scope, authority) => {
      await prepareFormWorkspace(tx, authority, scope, 'forms:create', input.workspaceId)
      const { schema, workspaceId } = await loadDraft(tx, scope, id)
      if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.duplicate' },
        request.headers.get('idempotency-key'), [id, input.title, input.workspaceId], formMetadataSchema, async () => {
          const created = await insertNamedDraft(tx, scope, input, schema, authority)
          await tx.emit('form.created', { title: created.title, workspaceId: created.workspaceId }, { subject: { type: 'form', id: created.id } })
          return created
        })
    })
    return jsonResponse(form, 201, { ...noStore, ETag: formTag(form) })
  }), {
    path: `${formPath}/theme-options`, method: 'get', operationId: 'listFormThemeOptions',
    summary: 'List theme options for an editable form', authentication: 'required', parameters: [formId, ...paging],
    responses: { 200: { description: 'Theme options and selection', schema: formThemeOptionsPageSchema } },
    async handler({ request, params }) {
      const { limit, after } = pagination(request, 'form-themes', themeIdSchema)
      const id = formIdSchema.parse(params.id)
      const result = await read(async (tx, scope, authority) => {
        const { themeId } = await loadForm(tx, scope, id, 'forms:edit', false, authority)
        const rows = await tx.query(`
          SELECT id, name FROM core.themes WHERE tenant_id = $1 AND archived_at IS NULL
            AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
        `, [scope.tenantId, after, limit + 1])
        const [current] = themeId === null ? [] : await tx.query(`
          SELECT id, name, (archived_at IS NOT NULL) AS archived FROM core.themes WHERE tenant_id = $1 AND id = $2
        `, [scope.tenantId, themeId])
        return { ...page('form-themes', rows.map(row => formThemeOptionSchema.parse(row)), limit),
          selected: current ? selectedFormThemeSchema.parse(current) : null }
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: formPath, method: 'get', operationId: 'getForm', summary: 'Read form metadata',
    authentication: 'required', parameters: [formId],
    responses: { 200: { description: 'Form metadata', schema: formMetadataSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const form = await read((tx, scope, authority) => loadForm(tx, scope, id, 'forms:read', false, authority))
      return jsonResponse(form, 200, { ...noStore, ETag: formTag(form) })
    },
  }, jsonBodyRoute({
    path: formPath, method: 'patch', operationId: 'updateForm', summary: 'Update form metadata',
    authentication: 'required', parameters: [formId, ifMatch], body: updateFormSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Updated form metadata', schema: formMetadataSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    if (Object.keys(input).length === 0) throw new WfError('validation.failed', 'Choose at least one form field to update')
    const id = formIdSchema.parse(params.id)
    const form = await withScope((primary, scope) => {
      const update = async (tx: SqlExecutor) => {
        const current = await loadForm(tx, scope, id, 'forms:edit', true)
        checkRevision(request, formTag(current))
        if (tx !== primary) {
          await requireFormWorkspace(primary, scope, 'forms:edit', current.workspaceId)
        }
        if (input.workspaceId && input.workspaceId !== current.workspaceId) {
          await prepareFormWorkspace(tx, primary, scope, 'forms:edit', input.workspaceId)
        }
        return updateForm(tx, scope, current, input)
      }
      return router ? router.write(scope.tenantId, primary, update) : update(primary)
    })
    return jsonResponse(form, 200, { ...noStore, ETag: formTag(form) })
  }), {
    path: formPath, method: 'delete', operationId: 'archiveForm', summary: 'Archive a form',
    authentication: 'required', parameters: [formId, ifMatch], responses: { 204: { description: 'Form archived' } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const blocked = await write(async (tx, scope, authority) => {
        const current = await loadForm(tx, scope, id, 'forms:delete', true, authority)
        checkRevision(request, formTag(current))
        if (await blocksManualRemoval(tx, authority, scope, id)) return true
        await tx.query(`
          UPDATE core.forms SET status = 'archived', deleted_at = statement_timestamp(), updated_at = statement_timestamp()
          WHERE tenant_id = $1 AND id = $2
        `, [scope.tenantId, id])
        await tx.emit('form.deleted', { title: current.title, workspaceId: current.workspaceId }, { subject: { type: 'form', id } })
        return false
      })
      if (blocked) throw legalHoldConflict()
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
