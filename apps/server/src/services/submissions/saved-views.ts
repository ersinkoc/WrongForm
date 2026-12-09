import { v } from '@oxog/vld'
import {
  createSavedViewSchema as createView, patchSavedViewSchema as patchView, savedViewIdSchema, savedViewSchema as record,
  savedViewsPageSchema as viewsPage, savedViewVisibilitySchema as visibility,
} from '@wrongform/builder-core/query'
import { appendAudit, newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { requireFormPermission, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import { currentSubmissionQueryCatalog, omitProtectedColumns } from './query-catalog.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'

type SavedViewKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
const collectionPath = '/api/v1/forms/{id}/views'
const itemPath = `${collectionPath}/{viewId}` as const
const formId: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
export { savedViewIdSchema }
const viewId: HttpParameter = { in: 'path', name: 'viewId', required: true, schema: savedViewIdSchema }
const row = record.omit({ visibility: true }).extend({ ownerId: v.string().nullable(), createdAt: v.date(), updatedAt: v.date() })
const columns = `id, form_id AS "formId", owner_id AS "ownerId", name, query, revision::float8 AS revision,
  created_at AS "createdAt", updated_at AS "updatedAt"`
const viewScope = `tenant_id = $1 AND form_id = $2 AND (owner_id IS NULL OR owner_id = $3)`
const noStore = { 'Cache-Control': 'no-store' }

function actorOwner(scope: FormScope) { return scope.actor.kind === 'user' ? scope.actor.id : null }

function targetOwner(scope: FormScope, workspaceId: string, value: v.infer<typeof visibility>) {
  if (value === 'shared') {
    requireFormPermission(scope, 'submissions:edit', workspaceId)
    return null
  }
  const owner = actorOwner(scope)
  if (!owner) throw new WfError('auth.forbidden', 'Personal views require a user account')
  return owner
}

function readRecord(raw: unknown) {
  const { ownerId, createdAt, updatedAt, ...rest } = row.parse(raw)
  return record.parse({ ...rest, visibility: ownerId === null ? 'shared' : 'personal',
    createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })
}

function viewTag(view: v.infer<typeof record>) {
  return recordTag(['saved-view', view.id, view.revision])
}

export async function readSavedView(tx: SqlExecutor, scope: FormScope, form: string, id: string, lock = false) {
  const [stored] = await tx.query(`
    SELECT ${columns} FROM core.saved_views WHERE ${viewScope} AND id = $4 ${lock ? 'FOR UPDATE' : ''}
  `, [scope.tenantId, form, actorOwner(scope), id])
  if (!stored) throw new WfError('saved_views.not_found', 'The saved view was not found')
  return readRecord(stored)
}

export function createSavedViewRoutes(kernel: SavedViewKernel, content?: Pick<TenantContentRouter, 'read' | 'write'>): readonly HttpRoute[] {
  const withRead = withFormReadScope(kernel, content)
  const withWrite = withFormScope(kernel, content)
  return [{
    path: collectionPath, method: 'get', operationId: 'listSavedViews', summary: 'List personal and shared response views',
    authentication: 'required', parameters: [formId, ...paging], responses: { 200: { description: 'Saved views', schema: viewsPage } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const listKey = `saved-views/${id}`
      const { limit, after } = pagination(request, listKey, savedViewIdSchema)
      const views = await withRead(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'submissions:read', false, authority)
        return tx.query(`
          SELECT ${columns} FROM core.saved_views WHERE ${viewScope}
          AND ($4::text IS NULL OR id > $4) ORDER BY id LIMIT $5
        `, [scope.tenantId, id, actorOwner(scope), after, limit + 1])
      })
      return jsonResponse(viewsPage.parse(page(listKey, views.map(readRecord), limit)), 200, noStore)
    },
  }, {
    path: itemPath, method: 'get', operationId: 'getSavedView', summary: 'Read a response view and its revision',
    authentication: 'required', parameters: [formId, viewId],
    responses: { 200: { description: 'Saved view', schema: record, headers: etagHeader } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const view = savedViewIdSchema.parse(params.viewId)
      const stored = await withRead(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'submissions:read', false, authority)
        return readSavedView(tx, scope, id, view)
      })
      return jsonResponse(stored, 200, { ...noStore, ETag: viewTag(stored) })
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createSavedView', summary: 'Save a personal or shared response view',
    authentication: 'required', parameters: [formId, idempotencyKey], body: createView, maxBodyBytes: 32_768,
    responses: { 201: { description: 'Saved view created', schema: record, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const created = await withWrite(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const form = await loadForm(tx, scope, id, 'submissions:read', false, authority)
      const owner = targetOwner(scope, form.workspaceId, input.visibility)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'submission.view.create' },
        request.headers.get('idempotency-key'), [id, input.name, input.visibility, canonicalJsonHash(input.query)], record, async () => {
          const { catalog, protectedFields } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, id, form.currentVersionId, authority)
          const query = omitProtectedColumns(input.query, protectedFields)
          compileSubmissionQuery(query, catalog)
          const [written] = await tx.query(`
            INSERT INTO core.saved_views (id,tenant_id,form_id,owner_id,name,query)
            VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING ${columns}
          `, [newId('svw'), scope.tenantId, id, owner, input.name, query])
          return readRecord(written)
        })
    })
    return jsonResponse(created, 201, { ...noStore, ETag: viewTag(created) })
  }), jsonBodyRoute({
    path: itemPath, method: 'patch', operationId: 'updateSavedView', summary: 'Update a saved response view',
    authentication: 'required', parameters: [formId, viewId, ifMatch], body: patchView, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Saved view updated', schema: record, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const view = savedViewIdSchema.parse(params.viewId)
    const updated = await withWrite(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const form = await loadForm(tx, scope, id, 'submissions:read', false, authority)
      const current = await readSavedView(tx, scope, id, view, true)
      if (current.visibility === 'shared') requireFormPermission(scope, 'submissions:edit', form.workspaceId)
      checkRevision(request, viewTag(current))
      const owner = targetOwner(scope, form.workspaceId, input.visibility ?? current.visibility)
      let query = current.query
      if (input.query) {
        const { catalog, protectedFields } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, id, form.currentVersionId, authority)
        query = omitProtectedColumns(input.query, protectedFields)
        compileSubmissionQuery(query, catalog)
      }
      const [stored] = await tx.query(`
        UPDATE core.saved_views
        SET owner_id = $5, name = $6, query = $7::jsonb, revision = revision + 1, updated_at = clock_timestamp()
        WHERE ${viewScope} AND id = $4 RETURNING ${columns}
      `, [scope.tenantId, id, actorOwner(scope), view, owner, input.name ?? current.name, query])
      return readRecord(stored)
    })
    return jsonResponse(updated, 200, { ...noStore, ETag: viewTag(updated) })
  }), {
    path: itemPath, method: 'delete', operationId: 'deleteSavedView', summary: 'Delete a saved response view',
    authentication: 'required', parameters: [formId, viewId, ifMatch],
    responses: { 204: { description: 'Saved view deleted' } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const view = savedViewIdSchema.parse(params.viewId)
      await withWrite(async (tx, scope, authority) => {
        await setSubmissionQueryTimeout(tx)
        const form = await loadForm(tx, scope, id, 'submissions:read', false, authority)
        const current = await readSavedView(tx, scope, id, view, true)
        if (current.visibility === 'shared') requireFormPermission(scope, 'submissions:edit', form.workspaceId)
        checkRevision(request, viewTag(current))
        await tx.query(`DELETE FROM core.saved_views WHERE ${viewScope} AND id = $4`, [scope.tenantId, id, actorOwner(scope), view])
        const event = await tx.emit('saved_view.deleted', { formId: id, visibility: current.visibility }, { subject: { type: 'saved_view', id: view } })
        await appendAudit(authority, { tenantId: scope.tenantId, actor: event.actor, subject: event.subject, action: event.type,
          data: {}, occurredAt: event.occurredAt, sourceEventId: event.id })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
