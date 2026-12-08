import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import { roleIdSchema } from '../../api/schemas/tenant-roles.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { scimGroupId } from './scim-groups.js'
import { scimRestrictedPermissions } from './scim-role-assignment.js'

const noStore = { 'Cache-Control': 'no-store' }
const groupPath = '/api/v1/tenant/scim-groups'
const group = v.strictObject({ id: scimGroupId, displayName: v.string() })
const search = v.string().trim().max(160)
const groupPage = v.strictObject({ items: v.array(group), nextCursor: v.string().nullable() })
const role = v.strictObject({ id: roleIdSchema, key: v.string(), name: v.string() })
const rolePage = v.strictObject({ items: v.array(role), nextCursor: v.string().nullable() })
const groupFields = 'id, display_name::text AS "displayName"'

export function createScimProvisioningOptionsRoutes(kernel: TenantManagementKernel): readonly HttpRoute[] {
  const { read } = tenantManagement(kernel, 'tenant:manage', 'session')
  return [{
    path: groupPath, method: 'get', operationId: 'listScimGroupOptions', summary: 'List active directory groups',
    authentication: 'required', parameters: [...paging, { name: 'q', in: 'query', required: false, schema: search }],
    responses: { 200: { description: 'Directory group options', schema: groupPage } },
    async handler({ request }) {
      const collection = 'scim-groups-admin'
      const { limit, after } = pagination(request, collection, scimGroupId)
      const query = search.parse(new URL(request.url).searchParams.get('q') ?? '')
      const rows = await read((tx, { tenantId }) => tx.query(`
        SELECT ${groupFields} FROM core.scim_groups WHERE tenant_id = $1 AND deleted_at IS NULL
          AND ($2::text IS NULL OR id > $2) AND ($3 = '' OR strpos(lower(display_name::text), lower($3)) > 0)
        ORDER BY id LIMIT $4
      `, [tenantId, after, query, limit + 1]))
      return jsonResponse(page(collection, rows.map(row => group.parse(row)), limit), 200, noStore)
    },
  }, {
    path: `${groupPath}/{id}`, method: 'get', operationId: 'readScimGroupOption', summary: 'Read an active directory group',
    authentication: 'required', parameters: [{ name: 'id', in: 'path', required: true, schema: scimGroupId }],
    responses: { 200: { description: 'Directory group option', schema: group } },
    async handler({ params }) {
      const id = scimGroupId.parse(params.id)
      const [row] = await read((tx, { tenantId }) => tx.query(`
        SELECT ${groupFields} FROM core.scim_groups WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
      `, [tenantId, id]))
      if (!row) throw new WfError('scim_group.not_found', 'The directory group was not found')
      return jsonResponse(group.parse(row), 200, noStore)
    },
  }, {
    path: '/api/v1/tenant/scim-role-options', method: 'get', operationId: 'listScimRoleOptions', summary: 'List roles eligible for directory assignment',
    authentication: 'required', parameters: paging,
    responses: { 200: { description: 'Directory role options', schema: rolePage } },
    async handler({ request }) {
      const collection = 'scim-role-options'
      const { limit, after } = pagination(request, collection, roleIdSchema)
      const rows = await read((tx, { tenantId }, allowed) => tx.query(`
        SELECT id, key, name FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL AND key <> 'owner'
          AND ($2::text IS NULL OR id > $2) AND permissions <@ $3::text[] AND NOT (permissions && $4::text[])
        ORDER BY id LIMIT $5
      `, [tenantId, after, [...allowed], scimRestrictedPermissions, limit + 1]))
      return jsonResponse(page(collection, rows.map(row => role.parse(row)), limit), 200, noStore)
    },
  }]
}
