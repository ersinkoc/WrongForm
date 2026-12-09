import { v } from '@oxog/vld'
import { newId, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, Outbox, PluginJobQueue, SqlExecutor, TenantContentRouter, WorkerJobQueue } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { eligibleSubmissionMembers } from '../submissions/assignees.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import type { createFormEmailRenderer } from './form-email.js'
import type { FormEmailSender } from './form-email-delivery.js'

const noticeKind = v.enum(['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice'])
const user = v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u)
const request = v.strictObject({ userId: user, notice: noticeKind })
const member = v.strictObject({
  recipient: v.email(), locale: v.string(), settings: v.unknown(), brandName: v.string(), dailyDigest: v.boolean(),
})
const subjectState = v.strictObject({
  formId: v.string(), submissionId: v.string(), workspaceId: v.string(), publisher: v.string(),
  assigneeType: v.enum(['user', 'role', 'email']).nullable(), assigneeId: v.string().nullable(),
})

interface WorkflowEmailOptions {
  readonly consumers: EventConsumers
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
  readonly content?: Pick<TenantContentRouter, 'writeAssignedWorkflowDigest'>
}

export function registerWorkflowMemberEmail({ consumers, publicUrl, render, send, content: recipientStore }: WorkflowEmailOptions) {
  const base = new URL(publicUrl)
  return consumers.registerCore('core.workflow.member_email_requested', 'send-workflow-member-email', async (event, { transaction, signal, now, auditTransaction }) => {
    const { tenantId, subject } = event
    if (!tenantId) return
    const { userId, notice } = request.parse(event.data)
    const workflow = notice === 'run_failed' || notice === 'workflow_notice'
    if (subject.type !== (workflow ? 'workflow_run' : 'workflow_task')) return
    const authority = auditTransaction ?? transaction
    const eligible = await loadMemberWorkflowEmail(transaction, authority, tenantId, userId, subject.id, notice)
    if (!eligible) return
    const { recipient, locale, settings, brandName, formId, submissionId, dailyDigest } = eligible
    if (dailyDigest) {
      signal.throwIfAborted()
      if (auditTransaction) {
        if (!recipientStore) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
        await recipientStore.writeAssignedWorkflowDigest(tenantId, authority, userId, sql =>
          queueWorkflowDigest(sql, tenantId, userId, event.id, subject.id, notice, now))
      } else {
        await queueWorkflowDigest(transaction, tenantId, userId, event.id, subject.id, notice, now)
      }
      return
    }
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name: brandName, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(authority, base)
    const inbox = new URL('/admin/forms/' + encodeURIComponent(formId) + '/submissions', origin)
    inbox.searchParams.set('response', submissionId)
    inbox.searchParams.set('organization', tenantId)
    if (!workflow) inbox.searchParams.set('task', subject.id)
    const content = render({ template: 'workflow-member', formTitle: brandName, inboxUrl: inbox.href, brand, locale, notice })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'workflow-member', locale, to: recipient, data: {}, content })
  })
}

async function loadMemberWorkflowEmail(transaction: SqlExecutor, authority: SqlExecutor, tenantId: string, userId: string,
  subjectId: string, notice: v.infer<typeof noticeKind>) {
  const failure = notice === 'run_failed'
  const workflow = notice === 'workflow_notice'
  const [raw] = await transaction.query(`
    SELECT f.id AS "formId", f.workspace_id AS "workspaceId", response.id AS "submissionId", version.published_by AS publisher,
      task.assignee_type AS "assigneeType", task.assignee_id AS "assigneeId"
    FROM core.workflow_runs r
    JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
    JOIN core.submissions response ON response.tenant_id = r.tenant_id AND response.id = r.submission_id
      AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
    JOIN core.forms f ON f.tenant_id = response.tenant_id AND f.id = response.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
    LEFT JOIN core.workflow_tasks task ON NOT $3::boolean AND NOT $4::boolean AND task.tenant_id = r.tenant_id AND task.run_id = r.id AND task.id = $2
    WHERE r.tenant_id = $1 AND (
      ($3 AND r.id = $2 AND r.status = 'failed')
      OR ($4 AND r.id = $2 AND r.status IN ('running','waiting','completed','failed'))
      OR (NOT $3 AND NOT $4 AND r.status IN ('running','waiting') AND task.status = 'open'
        AND (task.due_at IS NULL OR task.due_at > statement_timestamp()))
    )
  `, [tenantId, subjectId, failure, workflow])
  if (!raw) return
  const subject = subjectState.parse(raw)
  const [account] = await authority.query(`
    SELECT member.email AS recipient, member.locale, tenant.settings, tenant.name AS "brandName", member.workflow_daily_digest AS "dailyDigest"
    FROM core.tenants tenant
    JOIN core.workspaces workspace ON workspace.tenant_id = tenant.id AND workspace.id = $3 AND workspace.archived_at IS NULL
    JOIN core.tenant_member_directory member ON member.tenant_id = tenant.id AND member.user_id = $2
      AND member.status = 'active' AND member.user_active AND member.workflow_email
    WHERE tenant.id = $1 AND tenant.status = 'active' AND (
      ($4::boolean AND ($6 = member.user_id OR EXISTS (SELECT 1 FROM core.api_keys key
        WHERE key.tenant_id = tenant.id AND key.id = $6 AND key.created_by = member.user_id
          AND key.revoked_at IS NULL AND (key.expires_at IS NULL OR key.expires_at > statement_timestamp()))))
      OR $5::boolean
      OR (NOT $4 AND NOT $5 AND (($7::text = 'user' AND $8 = member.user_id) OR ($7 = 'role' AND $8 = member.role_id)))
    )
  `, [tenantId, userId, subject.workspaceId, failure, workflow, subject.publisher, subject.assigneeType, subject.assigneeId])
  if (!account) return
  const eligible = await eligibleSubmissionMembers(authority, tenantId, subject.workspaceId, {
    userIds: [userId], permissions: failure ? ['submissions:read', 'workflows:manage'] : ['submissions:read'], limit: 1,
  })
  return eligible.length ? { ...member.parse(account), formId: subject.formId, submissionId: subject.submissionId } : undefined
}

async function queueWorkflowDigest(tx: SqlExecutor, tenantId: string, userId: string, eventId: string, subjectId: string,
  notice: v.infer<typeof noticeKind>, now: Date) {
  const identity = v.strictObject({ id: v.string() })
  const [existing] = await tx.query(`SELECT source_event_id FROM core.workflow_email_digest_items
    WHERE tenant_id = $1 AND source_event_id = $2`, [tenantId, eventId])
  if (existing) return
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const due = new Date(day + 32 * 60 * 60_000)
  const [created] = await tx.query(`
    INSERT INTO core.workflow_email_digests (id, tenant_id, user_id, due_at) VALUES ($1,$2,$3,$4)
    ON CONFLICT (tenant_id, user_id, due_at) DO UPDATE SET requested_at = core.workflow_email_digests.requested_at
      WHERE core.workflow_email_digests.requested_at IS NULL
    RETURNING id
  `, [newId('evt'), tenantId, userId, due])
  if (!created) throw new WfError('workflow.digest_day_closed', 'The daily workflow digest is closed')
  await tx.query(`
    INSERT INTO core.workflow_email_digest_items (source_event_id, tenant_id, digest_id, notice, subject_id)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (source_event_id) DO NOTHING
  `, [eventId, tenantId, identity.parse(created).id, notice, subjectId])
}

const digestItem = v.strictObject({ notice: noticeKind, subjectId: v.string() })
const digestAccount = v.strictObject({ userId: user })
const dueDigest = v.strictObject({ tenantId: v.string(), id: v.string(), dueAt: v.date() })
const digestQueue = 'core.workflow.email-digests'

export function registerWorkflowDigestDelivery({ consumers, publicUrl, render, send }: WorkflowEmailOptions) {
  const base = new URL(publicUrl)
  return consumers.registerCore('core.workflow.member_digest_requested', 'send-workflow-digest', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'workflow_email_digest') return
    const [batch] = await transaction.query(`
      SELECT user_id AS "userId" FROM core.workflow_email_digests
      WHERE tenant_id = $1 AND id = $2 AND requested_at IS NOT NULL
    `, [tenantId, subject.id])
    if (!batch) return
    const { userId } = digestAccount.parse(batch)
    const items = await transaction.query(`
      SELECT DISTINCT notice, subject_id AS "subjectId" FROM core.workflow_email_digest_items
      WHERE tenant_id = $1 AND digest_id = $2 ORDER BY notice, subject_id
    `, [tenantId, subject.id])
    let recipient: v.infer<typeof member> | undefined
    let count = 0
    for (const raw of items) {
      signal.throwIfAborted()
      const { notice, subjectId } = digestItem.parse(raw)
      const entry = await loadMemberWorkflowEmail(transaction, authority, tenantId, userId, subjectId, notice)
      if (!entry?.dailyDigest) continue
      recipient ??= entry
      count += 1
    }
    if (!recipient) return
    const { brandName, locale, settings } = recipient
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name: brandName, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(authority, base)
    const inbox = new URL('/admin/', origin)
    inbox.searchParams.set('organization', tenantId)
    const content = render({ template: 'workflow-digest', formTitle: brandName, count, brand, locale, inboxUrl: inbox.href })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'workflow-digest', locale, to: recipient.recipient, data: {}, content })
  })
}

export function createWorkflowDigestDispatcher(database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>, outbox: Pick<Outbox, 'bind'>,
  report?: () => void, assignment?: TenantJobAssignment) {
  return async (now: Date, signal: AbortSignal) => {
    const candidates = await database.withPlatform('jobs', tx => tx.query(`
      SELECT batch.tenant_id AS "tenantId", batch.id, batch.due_at AS "dueAt" FROM core.workflow_email_digests batch
      JOIN core.tenants tenant ON tenant.id = batch.tenant_id AND tenant.status = 'active'
      WHERE batch.requested_at IS NULL AND batch.due_at <= $1 AND (
        ($2::text IS NULL AND tenant.db_target = 'shared') OR tenant.id = $2
      )
      ORDER BY batch.due_at, batch.id LIMIT 250
    `, [now, assignment?.tenantId ?? null]))
    for (const candidate of candidates) {
      signal.throwIfAborted()
      const { tenantId, id } = dueDigest.parse(candidate)
      try {
        await withTenantJobPlacement(database, assignment, tenantId, async sql => {
          const tx = outbox.bind(sql, { tenantId, actor: { kind: 'system' }, now, requestId: newId('req') })
          const [claimed] = await tx.query(`
            UPDATE core.workflow_email_digests SET requested_at = $3
            WHERE tenant_id = $1 AND id = $2 AND due_at <= $3 AND requested_at IS NULL RETURNING id
          `, [tenantId, id, now])
          if (claimed) await tx.emit('core.workflow.member_digest_requested', {}, { subject: { type: 'workflow_email_digest', id } })
        })
      } catch (error) {
        signal.throwIfAborted()
        if (!report) throw error
        report()
      }
    }
  }
}

export async function startWorkflowDigestWorker(queue: Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>,
  database: Pick<DatabasePools, 'withPlatform' | 'withTenant'>, outbox: Pick<Outbox, 'bind'>, report: () => void, assignment?: TenantJobAssignment) {
  const dispatch = createWorkflowDigestDispatcher(database, outbox, report, assignment)
  await queue.ensureQueue(digestQueue)
  await queue.configureCron(digestQueue, '* * * * *', 'core')
  return queue.work(digestQueue, async ({ signal }) => {
    const [time] = await database.withPlatform('jobs', tx => tx.query('SELECT clock_timestamp() AS now'))
    await dispatch(v.date().parse(time?.now), signal)
  })
}
