import { v } from '@oxog/vld'
import { appendAudit } from '../db/audit.js'
import type { DatabasePools, SqlExecutor } from '../db/pools.js'
import { tenantIdSchema } from '../db/tenant.js'
import { WfError } from '../errors.js'
import { activeFederatedSessionScope, unscopedLoginMethod } from './federated-session-scope.js'
import { accountSessionId, ownSessionRow, ownSessionsPageInput } from './own-sessions.js'
import { managementSessionExpiry } from './session-expiry.js'

const ownerScope = v.strictObject({ tenantId: tenantIdSchema, ownerId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u) })
const scope = v.strictObject({ ...ownerScope.shape, memberId: v.string().regex(/^mem_[0-9A-HJKMNP-TV-Z]{26}$/u) })
type OwnerScope = v.infer<typeof ownerScope>
type Scope = v.infer<typeof scope>
export const memberSessionRow = ownSessionRow.pick({ id: true, method: true, createdAt: true, expiresAt: true })
const revocationCount = v.strictObject({ count: v.number().int().min(0) })

async function requireOwner(tx: SqlExecutor, { tenantId, ownerId }: OwnerScope) {
  const [owner] = await tx.query(`
    SELECT m.id FROM core.memberships m
    JOIN core.roles r ON r.tenant_id = m.tenant_id AND r.id = m.role_id
    JOIN core.tenants t ON t.id = m.tenant_id
    WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.status = 'active' AND t.status = 'active'
      AND r.key = 'owner' AND r.is_system AND r.archived_at IS NULL
    FOR SHARE OF m, r
  `, [tenantId, ownerId])
  if (!owner) throw new WfError('auth.forbidden', 'An active organization owner session is required')
}

async function subject(tx: SqlExecutor, current: Scope) {
  const { tenantId, ownerId, memberId } = current
  await requireOwner(tx, current)
  const [member] = await tx.query(`
    SELECT m.user_id FROM core.memberships m JOIN core.users u ON u.id = m.user_id AND u.status = 'active'
    WHERE m.tenant_id = $1 AND m.id = $2 AND m.user_id <> $3 AND m.status = 'active' FOR SHARE OF m
  `, [tenantId, memberId, ownerId])
  if (typeof member?.user_id !== 'string') throw new WfError('member.not_found', 'The organization member was not found')
  return member.user_id
}

async function closeActiveSessions(tx: SqlExecutor, { tenantId, ownerId }: OwnerScope,
  member?: { readonly userId: string; readonly id: string }) {
  const [revoked] = await tx.query(`
    WITH eligible AS MATERIALIZED (
      SELECT s.id, s.user_id FROM core.sessions s
      WHERE s.active_tenant_id = $1 AND s.user_id <> $2
        AND ($3::text IS NULL OR s.user_id = $3) AND s.revoked_at IS NULL
        AND ${managementSessionExpiry} > statement_timestamp()
        AND (${unscopedLoginMethod} OR ${activeFederatedSessionScope})
        AND EXISTS (
          SELECT 1 FROM core.memberships m JOIN core.users u ON u.id = m.user_id AND u.status = 'active'
          WHERE m.tenant_id = $1 AND m.user_id = s.user_id AND m.status = 'active'
        )
      ORDER BY s.id FOR UPDATE OF s
    ), changed AS (
      UPDATE core.sessions s SET revoked_at = clock_timestamp()
      FROM eligible e WHERE s.id = e.id AND s.active_tenant_id = $1
        AND s.user_id = e.user_id AND s.revoked_at IS NULL AND ${managementSessionExpiry} > clock_timestamp()
      RETURNING s.id
    )
    SELECT count(*)::int AS count FROM changed
  `, [tenantId, ownerId, member?.userId ?? null])
  const { count } = revocationCount.parse(revoked)
  if (count > 0) await appendAudit(tx, {
    tenantId, actor: { type: 'user', id: ownerId }, action: 'auth.sessions.revoked',
    subject: member ? { type: 'membership', id: member.id } : { type: 'tenant', id: tenantId },
    data: { reason: 'tenant_owner', count },
  })
}

export function createMemberSessionAdministration(database: Pick<DatabasePools, 'withPlatform'>) {
  return {
    list(principal: Scope, options: v.infer<typeof ownSessionsPageInput>) {
      const current = scope.parse(principal)
      const { limit, after } = ownSessionsPageInput.parse(options)
      return database.withPlatform('identity', async tx => {
        const userId = await subject(tx, current)
        const rows = await tx.query(`
          SELECT s.id, s.primary_method AS method, s.created_at AS "createdAt", ${managementSessionExpiry} AS "expiresAt"
          FROM core.sessions s
          WHERE s.active_tenant_id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND ${managementSessionExpiry} > statement_timestamp()
            AND (${unscopedLoginMethod} OR ${activeFederatedSessionScope})
            AND ($3::text IS NULL OR s.id > $3)
          ORDER BY s.id LIMIT $4
        `, [current.tenantId, userId, after, limit + 1])
        return v.array(memberSessionRow).parse(rows)
      })
    },
    close(principal: Scope, sessionId: string) {
      const current = scope.parse(principal)
      const id = accountSessionId.parse(sessionId)
      return database.withPlatform('identity', async tx => {
        const userId = await subject(tx, current)
        const [target] = await tx.query(`SELECT revoked_at FROM core.sessions
          WHERE active_tenant_id = $1 AND user_id = $2 AND id = $3 FOR UPDATE`, [current.tenantId, userId, id])
        if (!target) throw new WfError('session.not_found', 'The organization session was not found')
        if (target.revoked_at !== null) return
        const [revoked] = await tx.query(`
          UPDATE core.sessions s SET revoked_at = clock_timestamp()
          WHERE s.active_tenant_id = $1 AND s.user_id = $2 AND s.id = $3 AND ${managementSessionExpiry} > clock_timestamp()
            AND (${unscopedLoginMethod} OR ${activeFederatedSessionScope}) RETURNING id
        `, [current.tenantId, userId, id])
        if (!revoked) throw new WfError('session.not_found', 'The active organization session was not found')
        await appendAudit(tx, {
          tenantId: current.tenantId, actor: { type: 'user', id: current.ownerId }, action: 'auth.session.revoked',
          subject: { type: 'session', id }, data: { reason: 'tenant_owner' },
        })
      })
    },
    closeMemberSessions(principal: Scope) {
      const current = scope.parse(principal)
      return database.withPlatform('identity', async tx => {
        const userId = await subject(tx, current)
        await closeActiveSessions(tx, current, { id: current.memberId, userId })
      })
    },
    closeOrganizationMemberSessions(principal: OwnerScope) {
      const current = ownerScope.parse(principal)
      return database.withPlatform('identity', async tx => {
        await requireOwner(tx, current)
        await closeActiveSessions(tx, current)
      })
    },
  }
}
