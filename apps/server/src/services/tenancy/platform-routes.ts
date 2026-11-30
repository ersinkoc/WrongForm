import { v } from '@oxog/vld'
import { newId, systemRolePermissions, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventOrigin, Outbox, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import {
  createPlanSchema, createTenantSchema, planIdSchema, planLimitsSchema, planSchema, plansPageSchema, tenantSchema, tenantsPageSchema,
} from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { replayCreation } from './creation-requests.js'

const noStore = { 'Cache-Control': 'no-store' }
const basePath = '/api/platform/v1'
const paging: readonly HttpParameter[] = [
  { in: 'query', name: 'limit', required: false, schema: v.string().regex(/^(?:[1-9][0-9]?|1[0-9]{2}|200)$/u) },
  { in: 'query', name: 'cursor', required: false, schema: v.string().max(96).regex(/^[A-Za-z0-9_-]+$/u) },
]
const idempotencyKey: HttpParameter = {
  in: 'header', name: 'Idempotency-Key', required: false, schema: v.string().max(128).regex(/^[!-~]+$/u),
}
const planColumns = 'id, name, limits, created_at AS "createdAt"'
const tenantColumns = 'id, slug, name, status, plan_id AS "planId", created_at AS "createdAt", updated_at AS "updatedAt"'
const storedLimits = planLimitsSchema.partial()
const planRow = planSchema.extend({ createdAt: v.date(), limits: storedLimits })
const tenantRow = tenantSchema.extend({ createdAt: v.date(), updatedAt: v.date() })

function readPlan(value: unknown) {
  const data = planRow.parse(value)
  const { forms, members, submissionsPerMonth, storageBytes, aiTokensPerMonth, customDomains } = data.limits
  const limits = {
    forms: forms ?? null, members: members ?? null, submissionsPerMonth: submissionsPerMonth ?? null,
    storageBytes: storageBytes ?? null, aiTokensPerMonth: aiTokensPerMonth ?? null, customDomains: customDomains ?? null,
  }
  return { ...data, limits, createdAt: data.createdAt.toISOString() }
}

function readTenant(value: unknown) {
  const data = tenantRow.parse(value)
  return { ...data, createdAt: data.createdAt.toISOString(), updatedAt: data.updatedAt.toISOString() }
}

function pagination(request: Request, collection: 'plans' | 'tenants') {
  const { searchParams } = new URL(request.url)
  const limit = Number(searchParams.get('limit') ?? 50)
  const cursor = searchParams.get('cursor')
  if (cursor === null) return { limit, after: null }
  const decoded = Buffer.from(cursor, 'base64url')
  const [kind, id, extra] = decoded.toString('utf8').split(':')
  const schema = collection === 'plans' ? planIdSchema : tenantIdSchema
  if (decoded.toString('base64url') !== cursor || kind !== collection || extra !== undefined || !schema.safeParse(id).success) {
    throw new WfError('validation.cursor', 'Invalid pagination cursor')
  }
  return { limit, after: id ?? null }
}

function page<Item extends { id: string }>(collection: 'plans' | 'tenants', rows: readonly Item[], limit: number) {
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: rows.length > limit && last ? Buffer.from(`${collection}:${last.id}`).toString('base64url') : null }
}

async function provisionTenant(
  sql: SqlExecutor, outbox: Outbox, origin: Omit<EventOrigin, 'tenantId'>, input: v.infer<typeof createTenantSchema>,
) {
  const [plan] = await sql.query('SELECT limits FROM core.plans WHERE id = $1 FOR SHARE', [input.planId])
  if (!plan) throw new WfError('plan.not_found', 'The selected plan was not found')
  if (storedLimits.parse(plan.limits).members === 0) throw new WfError('quota.members', 'The plan does not allow the initial owner')
  const [owner] = await sql.query(`SELECT id FROM core.users WHERE id = $1 AND status = 'active' FOR SHARE`, [input.ownerUserId])
  if (!owner) throw new WfError('user.not_found', 'An active owner was not found')

  const tenantId = newId('tnt')
  const [row] = await sql.query(`
    INSERT INTO core.tenants (id, slug, name, status, plan_id)
    VALUES ($1, $2, $3, 'active', $4) ON CONFLICT (slug) DO NOTHING RETURNING ${tenantColumns}
  `, [tenantId, input.slug, input.name, input.planId])
  if (!row) throw new WfError('conflict.tenant_slug', 'The tenant slug is already in use')
  const ownerRoleId = newId('rol')
  const roles = Object.entries(systemRolePermissions).map(([key, permissions]) => ({
    id: key === 'owner' ? ownerRoleId : newId('rol'),
    key, name: key.charAt(0).toUpperCase() + key.slice(1), permissions,
  }))
  await sql.query(`
    INSERT INTO core.roles (id, tenant_id, key, name, permissions, is_system)
    SELECT id, $1, key, name, permissions, true FROM jsonb_to_recordset($2::text::jsonb)
      AS role(id text, key text, name text, permissions text[])
  `, [tenantId, JSON.stringify(roles)])
  await sql.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1, $2, 'Root')`, [newId('ws'), tenantId])
  const membershipId = newId('mem')
  await sql.query(`
    INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')
  `, [membershipId, tenantId, input.ownerUserId, ownerRoleId])
  const events = outbox.bind(sql, { ...origin, tenantId })
  await events.emit('tenant.created', { slug: input.slug, planId: input.planId }, { subject: { type: 'tenant', id: tenantId } })
  await events.emit('member.joined', { userId: input.ownerUserId, roleKey: 'owner' }, { subject: { type: 'membership', id: membershipId } })
  return readTenant(row)
}

export function createPlatformTenancyRoutes({ database, kernel }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events'>
}): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Tenant provisioning requires a transactional outbox')

  function origin() {
    const scope = kernel.requests.require()
    if (scope.tenantId !== null || scope.actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required')
    return { requestId: scope.requestId, now: scope.now, actor: scope.actor }
  }
  return [{
    method: 'get', path: `${basePath}/plans`, operationId: 'listPlatformPlans', summary: 'List plans',
    authentication: 'platform', parameters: paging, responses: { 200: { description: 'Plan page', schema: plansPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'plans')
      const rows = await database.withPlatform('tenancy', sql => sql.query(`
        SELECT ${planColumns} FROM core.plans WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2
      `, [after, limit + 1]))
      return jsonResponse(page('plans', rows.map(readPlan), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: `${basePath}/plans`, operationId: 'createPlatformPlan', summary: 'Create a plan',
    authentication: 'platform', parameters: [idempotencyKey], body: createPlanSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Plan created', schema: planSchema } },
  }, async ({ request }, { id, name, limits }) => {
    const { actor } = origin()
    const parts = [id, name, limits.forms, limits.members, limits.submissionsPerMonth, limits.storageBytes, limits.aiTokensPerMonth, limits.customDomains]
    const result = await database.withPlatform('tenancy', sql => replayCreation(
      sql, actor.id, 'plan.create', request.headers.get('idempotency-key'), parts, planSchema, async () => {
        const [row] = await sql.query(`
          INSERT INTO core.plans (id, name, limits) VALUES ($1, $2, $3::jsonb)
          ON CONFLICT (id) DO NOTHING RETURNING ${planColumns}
        `, [id, name, limits])
        if (!row) throw new WfError('conflict.plan_id', 'The plan ID is already in use')
        return readPlan(row)
      },
    ))
    return jsonResponse(result, 201, noStore)
  }), {
    method: 'get', path: `${basePath}/tenants`, operationId: 'listPlatformTenants', summary: 'List tenants',
    authentication: 'platform', parameters: paging, responses: { 200: { description: 'Tenant page', schema: tenantsPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'tenants')
      const rows = await database.withPlatform('tenancy', sql => sql.query(`
        SELECT ${tenantColumns} FROM core.tenants WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2
      `, [after, limit + 1]))
      return jsonResponse(page('tenants', rows.map(readTenant), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: `${basePath}/tenants`, operationId: 'createPlatformTenant', summary: 'Provision a tenant',
    authentication: 'platform', parameters: [idempotencyKey], body: createTenantSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Tenant created', schema: tenantSchema } },
  }, async ({ request }, input) => {
    const scope = origin()
    const result = await database.withPlatform('tenancy', sql => replayCreation(
      sql, scope.actor.id, 'tenant.create', request.headers.get('idempotency-key'),
      [input.slug, input.name, input.planId, input.ownerUserId], tenantSchema, () => provisionTenant(sql, outbox, scope, input),
    ))
    return jsonResponse(result, 201, noStore)
  })]
}
