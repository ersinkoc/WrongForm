import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import {
  createWorkspaceGrantSchema, updateWorkspaceGrantSchema, workspaceGrantIdSchema, workspaceGrantsPageSchema, workspaceGrantSchema, workspaceIdSchema,
} from '../../api/schemas/tenant-workspaces.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { page, pagination, paging } from './pagination.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'
import { checkDelegation } from './tenant-management.js'
import type { TenantManagement } from './tenant-management.js'
import { loadWorkspace, workspaceId, workspacePath } from './workspace-records.js'

const collectionPath = `${workspacePath}/grants` as const
const detailPath = `${collectionPath}/{grantId}` as const
const noStore = { 'Cache-Control': 'no-store' }
const grantColumns = 'id, workspace_id AS "workspaceId", principal_type AS "principalType", principal_id AS "principalId", permissions'
const grantId: HttpParameter = { in: 'path', name: 'grantId', required: true, schema: workspaceGrantIdSchema }

async function requirePrincipal(sql: SqlExecutor, tenantId: string, type: 'user' | 'role', id: string) {
  const [principal] = type === 'role' ? await sql.query(`
    SELECT id FROM core.roles WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE
  `, [tenantId, id]) : await sql.query(`
    SELECT m.id FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.archived_at IS NULL FOR SHARE OF m, r
  `, [tenantId, id])
  if (!principal) throw new WfError('workspace_principal.not_found', 'The active user or role was not found in this tenant')
}

async function loadGrant(sql: SqlExecutor, tenantId: string, workspace: string, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${grantColumns}, ${revisionColumn} FROM core.workspace_grants
    WHERE tenant_id = $1 AND workspace_id = $2 AND id = $3 AND revoked_at IS NULL AND NOT scim_managed ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, workspace, id])
  return versioned('workspace_grant', row, value => workspaceGrantSchema.parse(value))
}

async function emitGrantsChanged(tx: OutboxTransaction, id: string) {
  await tx.emit('workspace.grants_changed', { workspaceId: id }, { subject: { type: 'workspace', id } })
}

export function createWorkspaceGrantRoutes({ read, mutate }: TenantManagement): readonly HttpRoute[] {
  return [{
    path: collectionPath, method: 'get', operationId: 'listWorkspaceGrants', summary: 'List direct grants for a workspace',
    authentication: 'required', parameters: [workspaceId, ...paging], responses: { 200: { description: 'Grant page', schema: workspaceGrantsPageSchema } },
    async handler({ request, params }) {
      const id = workspaceIdSchema.parse(params.id)
      const collection = `grants-${id}`
      const { limit, after } = pagination(request, collection, workspaceGrantIdSchema)
      const rows = await read(async (tx, { tenantId }) => {
        await loadWorkspace(tx, tenantId, id)
        return tx.query(`
          SELECT ${grantColumns} FROM core.workspace_grants WHERE tenant_id = $1 AND workspace_id = $2 AND revoked_at IS NULL AND NOT scim_managed
            AND ($3::text IS NULL OR id > $3) ORDER BY id LIMIT $4
        `, [tenantId, id, after, limit + 1])
      })
      return jsonResponse(page(collection, rows.map(row => workspaceGrantSchema.parse(row)), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: collectionPath, method: 'post', operationId: 'createWorkspaceGrant', summary: 'Grant permissions on a workspace',
    authentication: 'required', parameters: [workspaceId, idempotencyKey], body: createWorkspaceGrantSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Workspace grant created', schema: workspaceGrantSchema } },
  }, async ({ request, params }, { principalType, principalId, permissions }) => {
    const id = workspaceIdSchema.parse(params.id)
    const names = [...permissions].sort()
    const result = await mutate(async (tx, { tenantId, actor }, allowed) => {
      checkDelegation(allowed, names)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'workspace_grant.create' }, request.headers.get('idempotency-key'),
        [id, principalType, principalId, ...names], workspaceGrantSchema, async () => {
          await loadWorkspace(tx, tenantId, id, true)
          await requirePrincipal(tx, tenantId, principalType, principalId)
          const [existing] = await tx.query(`
            SELECT id FROM core.workspace_grants WHERE tenant_id = $1 AND workspace_id = $2
              AND principal_type = $3 AND principal_id = $4 AND revoked_at IS NULL AND NOT scim_managed LIMIT 1
          `, [tenantId, id, principalType, principalId])
          if (existing) throw new WfError('conflict.workspace_grant', 'The principal already has a grant on this workspace')
          const [row] = await tx.query(`
            INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
            VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${grantColumns}
          `, [newId('grt'), tenantId, id, principalType, principalId, names])
          const grant = workspaceGrantSchema.parse(row)
          await emitGrantsChanged(tx, id)
          return grant
        })
    })
    return jsonResponse(result, 201, noStore)
  }), {
    path: detailPath, method: 'get', operationId: 'getWorkspaceGrant', summary: 'Read a direct workspace grant',
    authentication: 'required', parameters: [workspaceId, grantId],
    responses: { 200: { description: 'Workspace grant', schema: workspaceGrantSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = workspaceIdSchema.parse(params.id)
      const target = workspaceGrantIdSchema.parse(params.grantId)
      const result = await read(async (tx, { tenantId }) => {
        await loadWorkspace(tx, tenantId, id)
        return loadGrant(tx, tenantId, id, target)
      })
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: detailPath, method: 'patch', operationId: 'updateWorkspaceGrant', summary: 'Update a direct workspace grant',
    authentication: 'required', parameters: [workspaceId, grantId, ifMatch], body: updateWorkspaceGrantSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Workspace grant', schema: workspaceGrantSchema, headers: etagHeader } },
  }, async ({ request, params }, { permissions }) => {
    const id = workspaceIdSchema.parse(params.id)
    const target = workspaceGrantIdSchema.parse(params.grantId)
    const result = await mutate(async (tx, { tenantId }, allowed) => {
      await loadWorkspace(tx, tenantId, id, true)
      const current = await loadGrant(tx, tenantId, id, target, true)
      checkRevision(request, current.etag)
      const before = [...current.body.permissions].sort()
      const names = [...permissions].sort()
      checkDelegation(allowed, [...before, ...names])
      if (JSON.stringify(before) === JSON.stringify(names)) return current
      await requirePrincipal(tx, tenantId, current.body.principalType, current.body.principalId)
      const [row] = await tx.query(`
        UPDATE core.workspace_grants SET permissions = $4 WHERE tenant_id = $1 AND workspace_id = $2 AND id = $3
        RETURNING ${grantColumns}, ${revisionColumn}
      `, [tenantId, id, target, names])
      const grant = versioned('workspace_grant', row, value => workspaceGrantSchema.parse(value))
      await emitGrantsChanged(tx, id)
      return grant
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: detailPath, method: 'delete', operationId: 'revokeWorkspaceGrant', summary: 'Revoke a direct workspace grant',
    authentication: 'required', parameters: [workspaceId, grantId, ifMatch], responses: { 204: { description: 'Workspace grant revoked' } },
    async handler({ request, params }) {
      const id = workspaceIdSchema.parse(params.id)
      const target = workspaceGrantIdSchema.parse(params.grantId)
      await mutate(async (tx, { tenantId }, allowed) => {
        await loadWorkspace(tx, tenantId, id, true)
        const current = await loadGrant(tx, tenantId, id, target, true)
        checkRevision(request, current.etag)
        checkDelegation(allowed, current.body.permissions)
        await tx.query(`
          UPDATE core.workspace_grants SET revoked_at = clock_timestamp() WHERE tenant_id = $1 AND workspace_id = $2 AND id = $3
        `, [tenantId, id, target])
        await emitGrantsChanged(tx, id)
      })
      return new Response(null, { status: 204, headers: noStore })
    },
  }]
}
