import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventOrigin, Outbox, SqlExecutor, SqlRow } from '@wrongform/kernel'
import { planIdSchema, planSchema, tenantSchema, updatePlanSchema, updateTenantSchema } from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { noStore, planColumns, platformPath, readPlan, readTenant, tenantColumns } from './platform-records.js'

const planId: HttpParameter = { in: 'path', name: 'id', required: true, schema: planIdSchema }
const tenantId: HttpParameter = { in: 'path', name: 'id', required: true, schema: tenantIdSchema }
const etagSchema = v.string().regex(/^"[0-9a-f]{64}"$/u)
const ifMatch: HttpParameter = { in: 'header', name: 'If-Match', required: true, schema: etagSchema }
const etagHeader = { ETag: etagSchema }
const revisionSchema = v.string().regex(/^[1-9][0-9]{0,18}$/u)
const revisionColumn = 'revision::text AS revision'

function versioned<Body extends { readonly id: string }>(
  kind: 'plan' | 'tenant', row: SqlRow | undefined, read: (value: unknown) => Body,
) {
  if (!row) throw new WfError(`${kind}.not_found`, 'The requested resource was not found')
  const { revision, ...record } = row
  const body = read(record)
  const version = revisionSchema.parse(revision)
  const tag = createHash('sha256').update(JSON.stringify([kind, body.id, version])).digest('hex')
  return { body, etag: `"${tag}"` }
}

function checkRevision(request: Request, etag: string) {
  if (request.headers.get('if-match') !== etag) throw new WfError('conflict.stale', 'The resource has changed since it was read')
}

async function loadPlan(sql: SqlExecutor, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${planColumns}, ${revisionColumn} FROM core.plans WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}
  `, [id])
  return versioned('plan', row, readPlan)
}

async function loadTenant(sql: SqlExecutor, id: string, lock = false) {
  const [row] = await sql.query(`
    SELECT ${tenantColumns}, ${revisionColumn} FROM core.tenants WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}
  `, [id])
  return versioned('tenant', row, readTenant)
}

export function createPlatformTenancyUpdateRoutes(
  database: Pick<DatabasePools, 'withPlatform'>, outbox: Outbox, origin: () => Omit<EventOrigin, 'tenantId'>,
): readonly HttpRoute[] {
  const planPath = `${platformPath}/plans/{id}` as const
  const tenantPath = `${platformPath}/tenants/{id}` as const
  return [{
    path: planPath, method: 'get', operationId: 'getPlatformPlan', summary: 'Read a plan',
    authentication: 'platform', parameters: [planId], responses: { 200: { description: 'Current plan', schema: planSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = planIdSchema.parse(params.id)
      const result = await database.withPlatform('tenancy', sql => loadPlan(sql, id))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: planPath, method: 'patch', operationId: 'updatePlatformPlan', summary: 'Update a plan',
    authentication: 'platform', parameters: [planId, ifMatch], body: updatePlanSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Current plan', schema: planSchema, headers: etagHeader }, 409: { description: 'Stale revision' } },
  }, async ({ params, request }, patch) => {
    const id = planIdSchema.parse(params.id)
    const actor = origin()
    const result = await database.withPlatform('tenancy', async sql => {
      const current = await loadPlan(sql, id, true)
      checkRevision(request, current.etag)
      const name = patch.name ?? current.body.name
      const limits = { ...current.body.limits, ...patch.limits }
      if (name === current.body.name && JSON.stringify(limits) === JSON.stringify(current.body.limits)) return current
      const [row] = await sql.query(`
        UPDATE core.plans SET name = $2, limits = $3::jsonb WHERE id = $1 RETURNING ${planColumns}, ${revisionColumn}
      `, [id, name, limits])
      const updated = versioned('plan', row, readPlan)
      await outbox.bind(sql, { ...actor, tenantId: null }).emit('plan.updated', { name }, { subject: { type: 'plan', id } })
      return updated
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  }), {
    path: tenantPath, method: 'get', operationId: 'getPlatformTenant', summary: 'Read a tenant',
    authentication: 'platform', parameters: [tenantId], responses: { 200: { description: 'Current tenant', schema: tenantSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = tenantIdSchema.parse(params.id)
      const result = await database.withPlatform('tenancy', sql => loadTenant(sql, id))
      return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: tenantPath, method: 'patch', operationId: 'updatePlatformTenant', summary: 'Update a tenant',
    authentication: 'platform', parameters: [tenantId, ifMatch], body: updateTenantSchema, maxBodyBytes: 4_096,
    responses: { 200: { description: 'Current tenant', schema: tenantSchema, headers: etagHeader }, 409: { description: 'Stale or deleted tenant' } },
  }, async ({ params, request }, patch) => {
    const id = tenantIdSchema.parse(params.id)
    const actor = origin()
    const result = await database.withPlatform('tenancy', async sql => {
      const current = await loadTenant(sql, id, true)
      checkRevision(request, current.etag)
      const previous = current.body
      if (previous.status === 'deleted') throw new WfError('conflict.tenant_deleted', 'A deleted tenant cannot be updated')
      const name = patch.name ?? previous.name
      const status = patch.status ?? previous.status
      const planId = patch.planId ?? previous.planId
      if (name === previous.name && status === previous.status && planId === previous.planId) return current
      if (planId !== previous.planId) {
        const [plan] = await sql.query('SELECT id FROM core.plans WHERE id = $1 FOR KEY SHARE', [planId])
        if (!plan) throw new WfError('plan.not_found', 'The selected plan was not found')
      }
      const [row] = await sql.query(`
        UPDATE core.tenants SET name = $2, status = $3, plan_id = $4, updated_at = clock_timestamp()
        WHERE id = $1 RETURNING ${tenantColumns}, ${revisionColumn}
      `, [id, name, status, planId])
      const updated = versioned('tenant', row, readTenant)
      const event = status === 'suspended' && previous.status !== status ? 'tenant.suspended' : 'tenant.updated'
      await outbox.bind(sql, { ...actor, tenantId: id }).emit(event, { slug: previous.slug, planId }, { subject: { type: 'tenant', id } })
      return updated
    })
    return jsonResponse(result.body, 200, { ...noStore, ETag: result.etag })
  })]
}
