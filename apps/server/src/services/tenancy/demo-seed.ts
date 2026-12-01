import type { v } from '@oxog/vld'
import { bindOutbox, EventCatalog, newId, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventOrigin, Outbox, SqlExecutor } from '@wrongform/kernel'
import type { createPlanSchema } from '../../api/schemas/platform-tenancy.js'
import { seedDemoForm } from './demo-form.js'
import { activateDefaultFormPlugins, insertPlatformPlan, provisionTenant } from './platform-provisioning.js'

const slug = 'wrongform-demo'
const teamPlan = 'demo-team'
const gibibyte = 1_024 ** 3
const plans: readonly v.infer<typeof createPlanSchema>[] = [
  { id: 'demo-starter', name: 'Starter', limits: { forms: 10, members: 5, submissionsPerMonth: 500, storageBytes: gibibyte, aiTokensPerMonth: 25_000, customDomains: 0 } },
  { id: teamPlan, name: 'Team', limits: { forms: 60, members: 25, submissionsPerMonth: 5_000, storageBytes: 10 * gibibyte, aiTokensPerMonth: 100_000, customDomains: 2 } },
  { id: 'demo-business', name: 'Business', limits: { forms: 300, members: 150, submissionsPerMonth: 50_000, storageBytes: 100 * gibibyte, aiTokensPerMonth: 1_000_000, customDomains: 10 } },
]

async function seedWorkspaces(sql: SqlExecutor, outbox: Pick<Outbox, 'bind'>, origin: EventOrigin) {
  const [root] = await sql.query(`SELECT id FROM core.workspaces WHERE tenant_id = $1 AND parent_id IS NULL`, [origin.tenantId])
  if (typeof root?.id !== 'string') throw new WfError('demo.workspace_missing', 'The demo organization has no root workspace')
  const transaction = outbox.bind(sql, origin)
  for (const name of ['İnsan Kaynakları', 'Operasyon', 'Satın Alma']) {
    const workspaceId = newId('ws')
    await sql.query('INSERT INTO core.workspaces (id, tenant_id, parent_id, name) VALUES ($1, $2, $3, $4)', [workspaceId, origin.tenantId, root.id, name])
    await transaction.emit('workspace.created', { workspaceId }, { subject: { type: 'workspace', id: workspaceId } })
  }
}

export function seedDemo(database: Pick<DatabasePools, 'withPlatform'>, email?: string) {
  const catalog = new EventCatalog()
  const outbox: Pick<Outbox, 'bind'> = { bind: (sql, origin) => bindOutbox(sql, catalog, origin) }
  return database.withPlatform('tenancy', async sql => {
    await sql.query("SELECT pg_advisory_xact_lock(hashtext('wrongform:seed-demo'))")
    const candidates = await sql.query(`SELECT id FROM core.users
      WHERE is_platform_admin AND status = 'active' AND ($1::text IS NULL OR lower(email::text) = lower($1::text))
      ORDER BY id LIMIT 2 FOR SHARE`, [email ?? null])
    const owner = candidates[0]?.id
    if (candidates.length !== 1 || typeof owner !== 'string') {
      throw new WfError('demo.owner_required', 'Select one active platform administrator with --owner-email')
    }
    const [existing] = await sql.query('SELECT id FROM core.tenants WHERE slug = $1 FOR UPDATE', [slug])
    if (typeof existing?.id === 'string') {
      const [membership] = await sql.query(`SELECT m.id FROM core.memberships m JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
        WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND r.key = 'owner' AND r.is_system AND r.archived_at IS NULL`,
      [existing.id, owner])
      if (!membership) throw new WfError('demo.tenant_conflict', 'The demo slug is owned by a different account')
    }

    const origin = { actor: { kind: 'system' }, now: new Date(), requestId: newId('req') } as const
    const createdPlans: string[] = []
    for (const plan of plans) {
      if (await insertPlatformPlan(sql, outbox, origin, plan)) createdPlans.push(plan.id)
    }
    let tenantId: string
    const previousId = typeof existing?.id === 'string' ? existing.id : undefined
    if (previousId !== undefined) {
      tenantId = previousId
      await activateDefaultFormPlugins(sql, tenantId)
    } else {
      const tenant = await provisionTenant(sql, outbox, origin, { name: 'WrongForm Demo', slug, planId: teamPlan, ownerUserId: owner })
      tenantId = tenant.id
      await seedWorkspaces(sql, outbox, { ...origin, tenantId })
    }
    const sampleFormId = await seedDemoForm(sql, outbox, { ...origin, tenantId }, owner)
    return { tenantId, created: previousId === undefined, createdPlans, ...(sampleFormId && { sampleFormId }) }
  })
}
