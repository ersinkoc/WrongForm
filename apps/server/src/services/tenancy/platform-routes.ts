import type { v } from '@oxog/vld'
import { newId, systemRolePermissions, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, Outbox, SecretKeyRing, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import {
  createPlanSchema, createTenantSchema, planIdSchema, planSchema, plansPageSchema, tenantSchema, tenantsPageSchema,
} from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { availableOwnerInvitationKeys, createInitialOwnerRoutes, resolveInitialOwner } from './initial-owner.js'
import type { OwnerInvitationDelivery, PlatformOrigin } from './initial-owner.js'
import { writeMemberInvitation } from './invitation-records.js'
import { page, pagination, paging } from './pagination.js'
import { noStore, planColumns, platformPath, readPlan, readTenant, storedLimits, tenantColumns } from './platform-records.js'
import { createPlatformTenancyUpdateRoutes } from './platform-updates.js'

async function provisionTenant(
  sql: SqlExecutor, outbox: Outbox, origin: PlatformOrigin, input: v.infer<typeof createTenantSchema>, ownerInvitationKeys?: SecretKeyRing,
) {
  const [plan] = await sql.query('SELECT limits FROM core.plans WHERE id = $1 FOR SHARE', [input.planId])
  if (!plan) throw new WfError('plan.not_found', 'The selected plan was not found')
  if (storedLimits.parse(plan.limits).members === 0) throw new WfError('quota.members', 'The plan does not allow the initial owner')
  const owner = await resolveInitialOwner(sql, input, ownerInvitationKeys)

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
  if (!owner.invitation) {
    await sql.query(`
      INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')
    `, [membershipId, tenantId, owner.userId, ownerRoleId])
  }
  const events = outbox.bind(sql, { ...origin, tenantId })
  await events.emit('tenant.created', { slug: input.slug, planId: input.planId }, { subject: { type: 'tenant', id: tenantId } })
  if (owner.invitation) {
    await writeMemberInvitation(events, owner.invitation.secretKeys, {
      tenantId, id: membershipId, userId: owner.userId, roleId: ownerRoleId, roleKey: 'owner',
      email: owner.invitation.email, invitedBy: origin.actor.id,
    })
  } else {
    await events.emit('member.joined', { userId: owner.userId, roleKey: 'owner' }, { subject: { type: 'membership', id: membershipId } })
  }
  return readTenant(row)
}

export function createPlatformTenancyRoutes({ database, kernel, ownerInvitations }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events'>
  readonly ownerInvitations?: OwnerInvitationDelivery
}): readonly HttpRoute[] {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Tenant provisioning requires a transactional outbox')

  function origin(): PlatformOrigin {
    const scope = kernel.requests.require()
    if (scope.tenantId !== null || scope.actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required')
    return { requestId: scope.requestId, now: scope.now, actor: { kind: 'user', id: scope.actor.id } }
  }
  return [{
    method: 'get', path: `${platformPath}/plans`, operationId: 'listPlatformPlans', summary: 'List plans',
    authentication: 'platform', parameters: paging, responses: { 200: { description: 'Plan page', schema: plansPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'plans', planIdSchema)
      const rows = await database.withPlatform('tenancy', sql => sql.query(`
        SELECT ${planColumns} FROM core.plans WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2
      `, [after, limit + 1]))
      return jsonResponse(page('plans', rows.map(readPlan), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: `${platformPath}/plans`, operationId: 'createPlatformPlan', summary: 'Create a plan',
    authentication: 'platform', parameters: [idempotencyKey], body: createPlanSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Plan created', schema: planSchema } },
  }, async ({ request }, { id, name, limits }) => {
    const scope = origin()
    const parts = [id, name, limits.forms, limits.members, limits.submissionsPerMonth, limits.storageBytes, limits.aiTokensPerMonth, limits.customDomains]
    const result = await database.withPlatform('tenancy', sql => replayCreation(
      sql, { actorId: scope.actor.id, operation: 'plan.create' }, request.headers.get('idempotency-key'), parts, planSchema, async () => {
        const [row] = await sql.query(`
          INSERT INTO core.plans (id, name, limits) VALUES ($1, $2, $3::jsonb)
          ON CONFLICT (id) DO NOTHING RETURNING ${planColumns}
        `, [id, name, limits])
        if (!row) throw new WfError('conflict.plan_id', 'The plan ID is already in use')
        await outbox.bind(sql, { ...scope, tenantId: null }).emit('plan.created', { name }, { subject: { type: 'plan', id } })
        return readPlan(row)
      },
    ))
    return jsonResponse(result, 201, noStore)
  }), {
    method: 'get', path: `${platformPath}/tenants`, operationId: 'listPlatformTenants', summary: 'List tenants',
    authentication: 'platform', parameters: paging, responses: { 200: { description: 'Tenant page', schema: tenantsPageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'tenants', tenantIdSchema)
      const rows = await database.withPlatform('tenancy', sql => sql.query(`
        SELECT ${tenantColumns} FROM core.tenants WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2
      `, [after, limit + 1]))
      return jsonResponse(page('tenants', rows.map(readTenant), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    method: 'post', path: `${platformPath}/tenants`, operationId: 'createPlatformTenant', summary: 'Provision a tenant',
    authentication: 'platform', parameters: [idempotencyKey], body: createTenantSchema, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Tenant created', schema: tenantSchema }, 503: { description: 'Owner invitation delivery is unavailable' } },
  }, async ({ request }, input) => {
    const scope = origin()
    const owner = 'ownerUserId' in input ? [input.ownerUserId] : ['invite', input.ownerEmail]
    const ownerInvitationKeys = 'ownerEmail' in input ? await availableOwnerInvitationKeys(ownerInvitations) : undefined
    const result = await database.withPlatform('tenancy', sql => replayCreation(
      sql, { actorId: scope.actor.id, operation: 'tenant.create' }, request.headers.get('idempotency-key'),
      [input.slug, input.name, input.planId, ...owner], tenantSchema, () => provisionTenant(sql, outbox, scope, input, ownerInvitationKeys),
    ))
    return jsonResponse(result, 201, noStore)
  }), ...createPlatformTenancyUpdateRoutes(database, outbox, origin), ...createInitialOwnerRoutes(database, outbox, origin, ownerInvitations)]
}
