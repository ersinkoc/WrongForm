import { v } from '@oxog/vld'
import type { SqlExecutor, TenantContentReader } from '@wrongform/kernel'
import { storedTenantSettings, tenantDetailsSchema, tenantUsageSchema, updateTenantSettingsSchema } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { noStore, tenantColumns, tenantRow } from './platform-records.js'
import { checkRevision, etagHeader, ifMatch, revisionColumn, versioned } from './record-revision.js'
import { tenantManagement } from './tenant-management.js'
import type { TenantManagementKernel } from './tenant-management.js'
import { readFormUsage, readMemberQuota, readMonthlySubmissionUsage, readStorageUsage } from './tenant-usage.js'

const path = '/api/v1/tenant'
const tenantSettingsRow = tenantRow.extend({ settings: v.record(v.unknown()) })
const columns = `${tenantColumns}, settings, ${revisionColumn}`

function readDetails(value: unknown) {
  const { settings, createdAt, updatedAt, ...tenant } = tenantSettingsRow.parse(value)
  return { ...tenant, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString(), settings: storedTenantSettings.parse(settings) }
}

async function loadSettings(sql: SqlExecutor, tenantId: string) {
  const [row] = await sql.query(`SELECT ${columns} FROM core.tenants WHERE id = $1`, [tenantId])
  return versioned('tenant', row, readDetails)
}

export function createTenantSettingsRoutes({ kernel, content }: {
  readonly kernel: TenantManagementKernel
  readonly content?: Pick<TenantContentReader, 'read'>
}): readonly HttpRoute[] {
  const { read } = tenantManagement(kernel, 'tenant:read')
  const { read: readUsage } = tenantManagement(kernel, 'tenant:read', undefined, content)
  const { mutate } = tenantManagement(kernel, 'tenant:manage')
  const settingsResponse = { 200: { description: 'Current tenant settings', schema: tenantDetailsSchema, headers: etagHeader } }

  return [{
    path, method: 'get', operationId: 'getTenantSettings', summary: 'Read the current tenant settings',
    authentication: 'required', responses: settingsResponse,
    async handler() {
      const revision = await read((tx, { tenantId }) => loadSettings(tx, tenantId))
      return jsonResponse(revision.body, 200, { ...noStore, ETag: revision.etag })
    },
  }, jsonBodyRoute({
    path, method: 'patch', operationId: 'updateTenantSettings', summary: 'Update the current tenant settings',
    authentication: 'required', parameters: [ifMatch], body: updateTenantSettingsSchema, maxBodyBytes: 4_096,
    responses: settingsResponse,
  }, async ({ request }, patch) => {
    const result = await mutate(async (tx, { tenantId }) => {
      const revision = await loadSettings(tx, tenantId)
      checkRevision(request, revision.etag)
      const { branding, ...fields } = patch.settings ?? {}
      const colors = branding && Object.keys(branding).length > 0 ? branding : null
      const name = patch.name ?? revision.body.name
      const previous = revision.body.settings
      const next = { ...previous, ...fields, branding: { ...previous.branding, ...colors } }
      if (name === revision.body.name && JSON.stringify(next) === JSON.stringify(previous)) return revision
      const [row] = await tx.query(`
        UPDATE core.tenants SET name = $2, settings = settings || $3::jsonb || CASE
          WHEN $4::jsonb IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('branding', (
            CASE WHEN jsonb_typeof(settings->'branding') = 'object' THEN settings->'branding' ELSE '{}'::jsonb END
          ) || $4::jsonb)
        END, updated_at = clock_timestamp()
        WHERE id = $1 RETURNING ${columns}
      `, [tenantId, name, fields, colors])
      const updated = versioned('tenant', row, readDetails)
      await tx.emit('tenant.updated', { slug: updated.body.slug, planId: updated.body.planId }, { subject: { type: 'tenant', id: tenantId } })
      return updated
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: `${path}/usage`, method: 'get', operationId: 'getTenantUsage', summary: 'Read the current tenant plan limits and usage',
    authentication: 'required', responses: { 200: { description: 'Tenant usage', schema: tenantUsageSchema } },
    async handler() {
      const usage = await readUsage(async (tx, { tenantId, now }, _allowed, authority) => {
        const { planId, planName, limits, used } = await readMemberQuota(authority, tenantId, 'reserved')
        const forms = await readFormUsage(tx, tenantId)
        const submissionsPerMonth = await readMonthlySubmissionUsage(tx, tenantId, now) ?? 0
        const { retained, reserved } = await readStorageUsage(tx, tenantId)
        return { planId, planName, limits, storage: { retainedBytes: String(retained), reservedBytes: String(reserved) }, usage: {
          forms, members: Number(used), submissionsPerMonth, storageBytes: retained <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(retained) : null,
          aiTokensPerMonth: null, customDomains: null,
        } }
      })
      return jsonResponse(tenantUsageSchema.parse(usage), 200, noStore)
    },
  }]
}
