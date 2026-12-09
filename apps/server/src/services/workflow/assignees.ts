import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import type { AssigneeSpec } from '@wrongform/workflow-engine'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'

interface Recipient {
  readonly type: 'user' | 'role' | 'email'
  readonly id: string
}

interface Scope {
  readonly tenantId: string
  readonly workspaceId: string
  readonly submissionId: string
  evaluate(source: string): unknown
}

const email = v.string().trim().pipe(v.email().max(254))
const userId = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const rowKey = v.string().min(1).max(512)
const permissions = ['submissions:read'] as const
const asUser = ({ id }: { id: string }): Recipient => ({ type: 'user', id })

async function lookupUser(tx: SqlExecutor, scope: Scope, candidate: unknown): Promise<Recipient[]> {
  const identity = userId.safeParse(candidate)
  if (identity.success) return (await eligibleSubmissionMembers(tx, scope.tenantId, scope.workspaceId,
    { userIds: [identity.data], permissions, limit: 1 })).map(asUser)
  const address = email.safeParse(candidate)
  if (!address.success) return []
  const [member] = await eligibleSubmissionMembers(tx, scope.tenantId, scope.workspaceId, { email: address.data, permissions, limit: 1 })
  if (member) return [asUser(member)]
  const [existing] = await tx.query(`
    SELECT user_id FROM core.tenant_member_directory WHERE tenant_id = $1 AND lower(email) = lower($2) LIMIT 1
  `, [scope.tenantId, address.data])
  return existing ? [] : [{ type: 'email', id: address.data }]
}

async function resolveRole(tx: SqlExecutor, scope: Scope, assignee: Extract<AssigneeSpec, { kind: 'role' }>): Promise<Recipient[]> {
  const [role] = await tx.query(`
    SELECT id FROM core.roles WHERE tenant_id = $1 AND key = $2 AND archived_at IS NULL
  `, [scope.tenantId, assignee.roleKey])
  const roleId = v.string().safeParse(role?.id)
  if (!roleId.success) return []
  if (assignee.mode === 'shared') {
    const [member] = await eligibleSubmissionMembers(tx, scope.tenantId, scope.workspaceId, { roleId: roleId.data, permissions, limit: 1 })
    return member ? [{ type: 'role', id: roleId.data }] : []
  }
  const members: Recipient[] = []
  let after: string | null = null
  const limit = 500
  while (true) {
    const batch = await eligibleSubmissionMembers(tx, scope.tenantId, scope.workspaceId, { roleId: roleId.data, after, permissions, limit })
    members.push(...batch.map(asUser))
    after = batch.at(-1)?.id ?? null
    if (batch.length < limit || after === null) return members
  }
}

function outsideAddress(candidate: unknown): Recipient[] {
  const address = email.safeParse(candidate)
  return address.success ? [{ type: 'email', id: address.data }] : []
}

export async function resolveWorkflowAssignees(tx: SqlExecutor, scope: Scope, assignee: AssigneeSpec, authority = tx): Promise<readonly Recipient[]> {
  switch (assignee.kind) {
    case 'user': {
      const identity = userId.safeParse(assignee.userId)
      return identity.success ? lookupUser(authority, scope, identity.data) : []
    }
    case 'email': return outsideAddress(assignee.email)
    case 'role': return resolveRole(authority, scope, assignee)
    case 'expr': return lookupUser(authority, scope, scope.evaluate(assignee.expr))
    case 'dataset': {
      const raw = scope.evaluate(assignee.keyExpr)
      const key = rowKey.safeParse(typeof raw === 'number' ? String(raw) : raw)
      if (!key.success) return []
      const [row] = await tx.query(`
        SELECT r.data -> $5::text AS value FROM core.datasets d JOIN core.dataset_rows r
          ON r.tenant_id = d.tenant_id AND r.dataset_id = d.id AND r.version = d.active_version
        WHERE d.tenant_id = $1 AND d.key = $2 AND d.archived_at IS NULL
          AND r.tenant_id = $1 AND r.row_key = $3 AND EXISTS (
            SELECT 1 FROM core.submissions WHERE tenant_id = $1 AND id = $4 AND deleted_at IS NULL AND anonymized_at IS NULL
          )
      `, [scope.tenantId, assignee.datasetKey, key.data, scope.submissionId, assignee.column])
      return lookupUser(authority, scope, row?.value)
    }
    case 'submitter': {
      const [row] = await tx.query(`
        SELECT respondent_email AS email FROM core.submissions
        WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL AND anonymized_at IS NULL AND verified_email_hash IS NOT NULL
      `, [scope.tenantId, scope.submissionId])
      return outsideAddress(row?.email)
    }
  }
}
