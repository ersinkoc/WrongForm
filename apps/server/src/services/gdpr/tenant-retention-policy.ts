import { v } from '@oxog/vld'
import { appendAudit, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { checkRevision, etagHeader, ifMatch, recordTag, revisionColumn } from '../tenancy/record-revision.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const path = '/api/v1/tenant/retention-policy'
const days = v.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable()
const input = v.strictObject({ minimumDays: days })
const schema = input.extend({ maximumNewRuleDays: days })
const stored = input.extend({ revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })
const response = { description: 'Organization response retention minimum', schema, headers: etagHeader }
const columns = 'response_retention_min_days::double precision AS "minimumDays", ' + revisionColumn

async function current(tx: SqlExecutor, tenantId: string) {
  const [row] = await tx.query(`SELECT ${columns} FROM core.tenants WHERE id = $1`, [tenantId])
  if (!row) throw new WfError('tenant.not_found', 'The organization was not found')
  return stored.parse(row)
}

export function createTenantRetentionPolicyRoutes(kernel: TenantManagementKernel, maximumNewRuleDays: number | null = null): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'tenant:manage', 'session')
  const tag = (tenantId: string, revision: string) => recordTag(['tenant-retention-policy', tenantId, revision, maximumNewRuleDays])
  const render = (tenantId: string, { minimumDays, revision }: v.infer<typeof stored>) => jsonResponse({ minimumDays, maximumNewRuleDays }, 200, {
    'Cache-Control': 'no-store', ETag: tag(tenantId, revision),
  })
  return [{
    path, method: 'get', operationId: 'readTenantRetentionPolicy', summary: 'Read the organization response retention minimum',
    authentication: 'required', responses: { 200: response },
    handler() { return read(async (tx, { tenantId }) => render(tenantId, await current(tx, tenantId))) },
  }, jsonBodyRoute({
    path, method: 'put', operationId: 'updateTenantRetentionPolicy', summary: 'Update the organization response retention minimum',
    authentication: 'required', parameters: [ifMatch], body: input, maxBodyBytes: 512, responses: { 200: response },
  }, ({ request }, { minimumDays }) => mutate(async (tx, { tenantId, actor, now }) => {
    const previous = await current(tx, tenantId)
    checkRevision(request, tag(tenantId, previous.revision))
    if (previous.minimumDays === minimumDays) return render(tenantId, previous)
    if (minimumDays !== null && maximumNewRuleDays !== null && minimumDays > maximumNewRuleDays) {
      throw new WfError('validation.response_retention_policy_limit', 'The retention minimum exceeds the installation maximum')
    }
    const [updated] = await tx.query(`UPDATE core.tenants SET response_retention_min_days = $2 WHERE id = $1 RETURNING ${columns}`,
      [tenantId, minimumDays])
    const next = stored.parse(updated)
    await appendAudit(tx, { tenantId, actor: { type: actor.kind, id: actor.id }, action: 'tenant.response_retention_policy_updated',
      subject: { type: 'tenant', id: tenantId }, data: { previousMinimumDays: previous.minimumDays, minimumDays }, occurredAt: now.toISOString() })
    return render(tenantId, next)
  }))]
}
