import { v } from '@oxog/vld'
import { appendAudit, federatedRoleMappingSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { validateFederatedMapping } from './federated-provider-settings.js'
import { synchronizeScimMembershipRoles } from './scim-role-assignment.js'

const path = '/api/v1/tenant/scim-role-mapping'
const noStore = { 'Cache-Control': 'no-store' }
const groupId = v.string().regex(/^scg_[0-9A-HJKMNP-TV-Z]{26}$/u)
const rules = federatedRoleMappingSchema.shape.rules.refine(
  items => items.length <= 200 && items.every(rule => groupId.safeParse(rule.equals).success),
  'Choose up to 200 distinct directory groups.',
)
const configuration = v.strictObject({ rules })
const row = configuration.extend({ revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })
const columns = `rules, ${revisionColumn}`
const response = { description: 'Directory role mapping', schema: configuration, headers: etagHeader }

export async function readScimRoleRules(tx: SqlExecutor, tenantId: string) {
  const [stored] = await tx.query(`SELECT ${columns} FROM core.scim_role_mappings WHERE tenant_id = $1`, [tenantId])
  return stored ? row.parse(stored) : { rules: [], revision: '0' }
}

function versioned(tenantId: string, value: Awaited<ReturnType<typeof readScimRoleRules>>) {
  return { body: { rules: value.rules }, headers: { ...noStore, ETag: recordTag(['scim-role-mapping', tenantId, value.revision]) } }
}

export function createScimRoleSettingsRoutes(kernel: TenantManagementKernel): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  return [{
    path, method: 'get', operationId: 'readScimRoleMapping', summary: 'Read directory role mapping',
    authentication: 'required', responses: { 200: response },
    async handler() {
      const current = await read(async (tx, { tenantId }) => versioned(tenantId, await readScimRoleRules(tx, tenantId)))
      return jsonResponse(current.body, 200, current.headers)
    },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateScimRoleMapping', summary: 'Update directory role mapping',
    authentication: 'required', responses: { 200: response }, parameters: [ifMatch], body: configuration, maxBodyBytes: 64 * 1_024,
  }, async ({ request }, input) => {
    const saved = await mutate(async (tx, scope, allowed) => {
      const { tenantId } = scope
      const current = await readScimRoleRules(tx, tenantId)
      checkRevision(request, recordTag(['scim-role-mapping', tenantId, current.revision]))
      if (current.revision === '0' && input.rules.length === 0) return versioned(tenantId, current)
      const groupIds = input.rules.map(rule => rule.equals)
      const groups = await tx.query(`SELECT id FROM core.scim_groups WHERE tenant_id = $1
        AND id = ANY($2::text[]) AND deleted_at IS NULL FOR SHARE`, [tenantId, groupIds])
      if (groups.length !== groupIds.length) throw new WfError('validation.scim_mapping', 'Choose active directory groups from this organization')
      await validateFederatedMapping(tx, tenantId, allowed, {
        source: 'group', attribute: 'groups', rules: input.rules, defaultRoleKey: 'viewer', syncOnLogin: true,
      }, 'scim')
      const [updated] = await tx.query(`
        INSERT INTO core.scim_role_mappings AS current (tenant_id, rules) VALUES ($1,$2::text::jsonb)
        ON CONFLICT (tenant_id) DO UPDATE SET rules = EXCLUDED.rules, revision = current.revision + 1,
          updated_at = statement_timestamp() WHERE current.rules IS DISTINCT FROM EXCLUDED.rules
        RETURNING ${columns}
      `, [tenantId, JSON.stringify(input.rules)])
      if (!updated) return versioned(tenantId, current)
      await synchronizeScimMembershipRoles(tx, tenantId)
      await appendAudit(tx, {
        tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'scim.role_mapping_updated',
        subject: { type: 'tenant', id: tenantId }, data: { ruleCount: input.rules.length },
      })
      return versioned(tenantId, row.parse(updated))
    })
    return jsonResponse(saved.body, 200, saved.headers)
  })]
}
