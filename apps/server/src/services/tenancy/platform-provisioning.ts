import type { v } from '@oxog/vld'
import { newId, systemRolePermissions, WfError } from '@wrongform/kernel'
import type { EventOrigin, initialTenantSecurityPolicy, Outbox, SecretKeyRing, SqlExecutor } from '@wrongform/kernel'
import type { createPlanSchema, createTenantSchema } from '../../api/schemas/platform-tenancy.js'
import { resolveInitialOwner } from './initial-owner.js'
import { writeMemberInvitation } from './invitation-records.js'
import { planColumns, readPlan, readTenant, storedLimits, tenantColumns } from './platform-records.js'

export async function insertPlatformPlan(sql: SqlExecutor, outbox: Pick<Outbox, 'bind'>, origin: Omit<EventOrigin, 'tenantId'>,
  { id, name, limits }: v.infer<typeof createPlanSchema>) {
  const [row] = await sql.query(`
    INSERT INTO core.plans (id, name, limits) VALUES ($1, $2, $3::jsonb)
    ON CONFLICT (id) DO NOTHING RETURNING ${planColumns}
  `, [id, name, limits])
  if (!row) return null
  await outbox.bind(sql, { ...origin, tenantId: null }).emit('plan.created', { name }, { subject: { type: 'plan', id } })
  return readPlan(row)
}

export async function activateDefaultFormPlugins(sql: SqlExecutor, tenantId: string): Promise<void> {
  await sql.query(`
    INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled)
    SELECT t.id, i.plugin_id, true FROM core.plugin_installations i
    JOIN core.tenants t ON t.id = $1 AND t.status = 'active'
    WHERE (i.plugin_id, i.package_name) IN (
      ('ai-pii-guard', '@wrongform/plugin-ai-pii-guard'),
      ('core-display', '@wrongform/plugin-core-display'),
      ('core-fields', '@wrongform/plugin-core-fields'),
      ('core-functions', '@wrongform/plugin-core-functions'),
      ('core-lints', '@wrongform/plugin-core-lints'),
      ('core-validators', '@wrongform/plugin-core-validators'),
      ('exports-core', '@wrongform/plugin-exports-core'),
      ('locale-de', '@wrongform/plugin-locale-de'),
      ('locale-ee', '@wrongform/plugin-locale-ee'),
      ('locale-en', '@wrongform/plugin-locale-en'),
      ('locale-tr', '@wrongform/plugin-locale-tr'),
      ('pdf-chromium', '@wrongform/plugin-pdf-chromium'),
      ('pdf-designer', '@wrongform/plugin-pdf-designer'),
      ('pdf-overlay', '@wrongform/plugin-pdf-overlay'),
      ('workflow-core-steps', '@wrongform/plugin-workflow-core-steps')
    ) AND i.trust = 'core' AND i.status = 'installed'
    ON CONFLICT (tenant_id, plugin_id) DO NOTHING
  `, [tenantId])
}

export async function provisionTenant(
  sql: SqlExecutor, outbox: Pick<Outbox, 'bind'>, origin: Omit<EventOrigin, 'tenantId'>, input: v.infer<typeof createTenantSchema>,
  { ownerInvitationKeys, securityPolicy }: {
    readonly ownerInvitationKeys?: SecretKeyRing | undefined
    readonly securityPolicy?: ReturnType<typeof initialTenantSecurityPolicy> | undefined
  } = {},
) {
  const [plan] = await sql.query('SELECT limits FROM core.plans WHERE id = $1 FOR SHARE', [input.planId])
  if (!plan) throw new WfError('plan.not_found', 'The selected plan was not found')
  if (storedLimits.parse(plan.limits).members === 0) throw new WfError('quota.members', 'The plan does not allow the initial owner')
  const owner = await resolveInitialOwner(sql, input, ownerInvitationKeys)

  const tenantId = newId('tnt')
  const [row] = await sql.query(`
    INSERT INTO core.tenants (id, slug, name, status, plan_id, security_policy)
    VALUES ($1, $2, $3, 'active', $4, $5::jsonb) ON CONFLICT (slug) DO NOTHING RETURNING ${tenantColumns}
  `, [tenantId, input.slug, input.name, input.planId, securityPolicy ?? {}])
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
  await activateDefaultFormPlugins(sql, tenantId)
  const membershipId = newId('mem')
  if (!owner.invitation) {
    await sql.query(`
      INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status) VALUES ($1, $2, $3, $4, 'active')
    `, [membershipId, tenantId, owner.userId, ownerRoleId])
  }
  const events = outbox.bind(sql, { ...origin, tenantId })
  await events.emit('tenant.created', { slug: input.slug, planId: input.planId }, { subject: { type: 'tenant', id: tenantId } })
  if (owner.invitation) {
    if (origin.actor.kind !== 'user') throw new WfError('auth.forbidden', 'A platform session is required to invite the owner')
    await writeMemberInvitation(events, owner.invitation.secretKeys, {
      tenantId, id: membershipId, userId: owner.userId, roleId: ownerRoleId, roleKey: 'owner',
      email: owner.invitation.email, invitedBy: origin.actor.id,
    })
  } else {
    await events.emit('member.joined', { userId: owner.userId, roleKey: 'owner' }, { subject: { type: 'membership', id: membershipId } })
  }
  return readTenant(row)
}
