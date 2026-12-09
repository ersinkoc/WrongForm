import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import {
  createWorkspaceSchema, updateWorkspaceSchema, workspaceIdSchema, workspaceSchema, workspacesPageSchema,
} from '../../api/schemas/tenant-workspaces.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { page, pagination, paging } from './pagination.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'
import { checkDelegation, tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'
import { createWorkspaceGrantRoutes } from './workspace-grant-routes.js'
import { loadWorkspace, parentPermissions, readWorkspace, workspaceColumns, workspaceId, workspacePath } from './workspace-records.js'

const collection = 'workspaces'
const collectionPath = '/api/v1/workspaces'
const noStore = { 'Cache-Control': 'no-store' }

export function createTenantWorkspaceRoutes({ kernel, content }: {
  readonly kernel: TenantManagementKernel
  readonly content?: Pick<TenantContentReader, 'read'>
}): readonly HttpRoute[] {
  const management = tenantManagement(kernel, 'workspaces:manage')
  const { read, mutate } = management
  return [{
    path: collectionPath, method: 'get', operationId: 'listTenantWorkspaces', summary: 'List tenant workspaces',
    authentication: 'required', parameters: paging, responses: { 200: { description: 'Workspace page', schema: workspacesPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, collection, workspaceIdSchema)
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${workspaceColumns} FROM core.workspaces WHERE tenant_id = $1 AND archived_at IS NULL
          AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3
      `, [tenantId, after, limit + 1]))
      return jsonResponse(page(collection, rows.map(readWorkspace), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createTenantWorkspace', summary: 'Create a child workspace',
    authentication: 'required', parameters: [idempotencyKey], body: createWorkspaceSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Workspace created', schema: workspaceSchema } },
  }, async ({ request }, { parentId, name }) => {
    const result = await mutate((tx, { tenantId, actor }, allowed) => replayCreation(
      tx, { tenantId, actorId: actor.id, operation: 'workspace.create' }, request.headers.get('idempotency-key'),
      [parentId, name], workspaceSchema, async () => {
        checkDelegation(allowed, await parentPermissions(tx, tenantId, parentId, null))
        const id = newId('ws')
        const [row] = await tx.query(`
          INSERT INTO core.workspaces (id, tenant_id, parent_id, name) VALUES ($1, $2, $3, $4) RETURNING ${workspaceColumns}
        `, [id, tenantId, parentId, name])
        const workspace = readWorkspace(row)
        await tx.emit('workspace.created', { workspaceId: id }, { subject: { type: 'workspace', id } })
        return workspace
      },
    ))
    return jsonResponse(result, 201, noStore)
  }), {
    path: workspacePath, method: 'get', operationId: 'getTenantWorkspace', summary: 'Read a workspace',
    authentication: 'required', parameters: [workspaceId],
    responses: { 200: { description: 'Workspace', schema: workspaceSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = workspaceIdSchema.parse(params.id)
      const result = await read((tx, { tenantId }) => loadWorkspace(tx, tenantId, id))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: workspacePath, method: 'patch', operationId: 'updateTenantWorkspace', summary: 'Rename or move a workspace',
    authentication: 'required', parameters: [workspaceId, ifMatch], body: updateWorkspaceSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Workspace', schema: workspaceSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = workspaceIdSchema.parse(params.id)
    const result = await mutate(async (tx, { tenantId }, allowed) => {
      const current = await loadWorkspace(tx, tenantId, id, true)
      checkRevision(request, current.etag)
      const { name: oldName, parentId: oldParent } = current.body
      const parentId = input.parentId ?? oldParent
      const name = input.name ?? oldName
      if (parentId === oldParent && name === oldName) return current
      if (parentId !== oldParent) {
        if (oldParent === null) throw new WfError('conflict.workspace_root', 'A root workspace cannot be moved')
        if (parentId !== null) checkDelegation(allowed, await parentPermissions(tx, tenantId, parentId, id))
        checkDelegation(allowed, await parentPermissions(tx, tenantId, oldParent, null))
      }
      const [row] = await tx.query(`
        UPDATE core.workspaces SET parent_id = $3, name = $4 WHERE tenant_id = $1 AND id = $2
        RETURNING ${workspaceColumns}, ${revisionColumn}
      `, [tenantId, id, parentId, name])
      const result = versioned('workspace', row, readWorkspace)
      await tx.emit('workspace.updated', { workspaceId: id }, { subject: { type: 'workspace', id } })
      return result
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: workspacePath, method: 'delete', operationId: 'archiveTenantWorkspace', summary: 'Archive an unused leaf workspace',
    authentication: 'required', parameters: [workspaceId, ifMatch], responses: { 204: { description: 'Workspace archived' } },
    async handler({ request, params }) {
      const id = workspaceIdSchema.parse(params.id)
      await mutate(async (tx, { tenantId }, allowed) => {
        const current = await loadWorkspace(tx, tenantId, id, true)
        checkRevision(request, current.etag)
        if (current.body.parentId === null) throw new WfError('conflict.workspace_root', 'A root workspace cannot be archived')
        const [blocked] = await tx.query(`
          SELECT 1 FROM core.workspaces WHERE tenant_id = $1 AND parent_id = $2 AND archived_at IS NULL
          UNION ALL
          SELECT 1 FROM core.workspace_grants WHERE tenant_id = $1 AND workspace_id = $2 AND revoked_at IS NULL
          LIMIT 1
        `, [tenantId, id])
        if (blocked) throw new WfError('conflict.workspace_in_use', 'The workspace has active children, grants or forms')
        const findForm = async (storage: SqlExecutor) => storage.query(
          'SELECT 1 FROM core.forms WHERE tenant_id = $1 AND workspace_id = $2 AND deleted_at IS NULL LIMIT 1', [tenantId, id])
        const [form] = await (content ? content.read(tenantId, tx, findForm) : findForm(tx))
        if (form) throw new WfError('conflict.workspace_in_use', 'The workspace has active children, grants or forms')
        checkDelegation(allowed, await parentPermissions(tx, tenantId, current.body.parentId, null))
        await tx.query('UPDATE core.workspaces SET archived_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2', [tenantId, id])
        await tx.emit('workspace.deleted', { workspaceId: id }, { subject: { type: 'workspace', id } })
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }, ...createWorkspaceGrantRoutes(management)]
}
