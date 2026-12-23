import { initialTenantSecurityPolicy, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, WrongformKernel } from '@wrongform/kernel'
import {
  createPlanSchema, createTenantSchema, planIdSchema, planSchema, plansPageSchema, tenantSchema, tenantsPageSchema,
} from '../../api/schemas/platform-tenancy.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { idempotencyKey, replayCreation } from './creation-requests.js'
import { availableOwnerInvitationKeys, createInitialOwnerRoutes } from './initial-owner.js'
import type { OwnerInvitationDelivery, PlatformOrigin } from './initial-owner.js'
import { page, pagination, paging } from './pagination.js'
import { noStore, planColumns, platformPath, readPlan, readTenant, tenantColumns } from './platform-records.js'
import { insertPlatformPlan, provisionTenant } from './platform-provisioning.js'
import { createPlatformTenancyUpdateRoutes } from './platform-updates.js'

export function createPlatformTenancyRoutes({ database, kernel, ownerInvitations, secondFactor }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events'>
  readonly ownerInvitations?: OwnerInvitationDelivery
  /** New organizations require a second factor for owners and administrators while the installation can enroll one. */
  readonly secondFactor?: { readonly available: () => boolean; readonly platformTtlHours: number }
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
    const parts = [id, name, limits.forms, limits.members, limits.submissionsPerMonth, limits.storageBytes, limits.aiTokensPerMonth,
      limits.customDomains, ...(limits.byokUnlimited === true ? ['byokUnlimited'] : [])]
    const result = await database.withPlatform('tenancy', sql => replayCreation(
      sql, { actorId: scope.actor.id, operation: 'plan.create' }, request.headers.get('idempotency-key'), parts, planSchema, async () => {
        const plan = await insertPlatformPlan(sql, outbox, scope, { id, name, limits })
        if (!plan) throw new WfError('conflict.plan_id', 'The plan ID is already in use')
        return plan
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
      [input.slug, input.name, input.planId, ...owner], tenantSchema, () => provisionTenant(sql, outbox, scope, input, {
        ownerInvitationKeys, securityPolicy: secondFactor?.available() ? initialTenantSecurityPolicy(secondFactor.platformTtlHours) : undefined,
      }),
    ))
    return jsonResponse(result, 201, noStore)
  }), ...createPlatformTenancyUpdateRoutes(database, outbox, origin), ...createInitialOwnerRoutes(database, outbox, origin, ownerInvitations)]
}
