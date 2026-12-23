import { v } from '@oxog/vld'
import type { EventData, EventEnvelope } from '@wrongform/plugin-sdk'
import { aiPiiPolicySchema, pluginIdSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'

const nonEmpty = v.string().min(1)
const eventId = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/)
export const workflowWorkRetrySchema = v.strictObject({
  attempt: v.number().int().min(1).max(3), originalEventId: eventId, at: v.iso.datetime({ offset: true }),
})
const notificationId = v.string().regex(/^ntf_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const eventTypeSchema = v.string().regex(/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/)
const versionSchema = v.number().int().positive().max(2_147_483_647)
const jsonData = v.json<EventData>()

export const eventEnvelopeSchema = v.strictObject({
  id: eventId,
  type: eventTypeSchema,
  version: versionSchema,
  tenantId: v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
  occurredAt: v.iso.datetime({ offset: true }),
  actor: v.strictObject({
    type: v.enum(['user', 'respondent', 'apiKey', 'system', 'plugin']),
    id: nonEmpty.nullable(),
  }),
  subject: v.strictObject({ type: nonEmpty, id: nonEmpty }),
  data: jsonData,
  correlationId: nonEmpty,
  causationId: eventId.exactOptional(),
}).transform(({ causationId, ...event }): EventEnvelope<EventData> =>
  causationId === undefined ? event : { ...event, causationId },
)

type EventSchema = v.Schema<unknown, unknown, unknown>
const tenant = v.strictObject({ slug: nonEmpty, planId: nonEmpty })
const member = v.strictObject({ userId: nonEmpty, roleKey: nonEmpty })
const plugin = v.strictObject({ pluginId: pluginIdSchema, version: nonEmpty })
const role = v.strictObject({ key: nonEmpty })
const workspace = v.strictObject({ workspaceId: nonEmpty })
const form = v.strictObject({ title: nonEmpty, workspaceId: nonEmpty })
const accessLink = v.strictObject({ formId: nonEmpty, kind: v.enum(['public', 'single_use', 'personal', 'expiring']) })
const file = v.strictObject({ ownerType: nonEmpty, ownerId: nonEmpty, mime: nonEmpty, size: v.number().int().min(0) })
export const legalHoldEventData = v.strictObject({ subjectType: v.enum(['form', 'submission']), subjectId: nonEmpty })
export const expiredExportEventData = v.strictObject({ fileId: nonEmpty })
export const retentionCompletedEventData = v.strictObject({ formId: nonEmpty, publicationId: nonEmpty,
  action: v.enum(['anonymize', 'delete']), afterDays: v.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })
export const responseEncryptionRewrittenEventData = v.strictObject({
  submissionIds: v.array(nonEmpty).min(1).max(200), keyVersion: v.number().int().positive().max(2_147_483_647),
})

export const dashboardReportRequestedType = 'core.dashboard_report_requested'
export const dashboardReportRequestedSchema = v.strictObject({
  userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u),
  dueAt: v.iso.datetime(),
  scheduleRevision: v.string().regex(/^[1-9][0-9]{0,18}$/u),
})

const CORE_EVENTS: Readonly<Record<string, EventSchema>> = {
  'tenant.created': tenant,
  'tenant.updated': tenant,
  'tenant.ai_settings_updated': v.strictObject({
    provider: nonEmpty.nullable(), model: nonEmpty.nullable(), requireLocalForSubmissionData: v.boolean().exactOptional(),
    piiPolicy: aiPiiPolicySchema.exactOptional(),
  }),
  'tenant.suspended': tenant,
  'member.invited': member,
  'member.joined': member,
  'member.removed': member,
  'plugin.enabled': plugin,
  'plugin.disabled': plugin,
  'plugin.config_updated': plugin,
  'plugin.secret_updated': plugin,
  'member.updated': member,
  'role.created': role,
  'role.updated': role,
  'role.deleted': role,
  'workspace.created': workspace,
  'workspace.updated': workspace,
  'workspace.deleted': workspace,
  'workspace.grants_changed': workspace,
  'plan.created': v.strictObject({ name: nonEmpty }),
  'plan.updated': v.strictObject({ name: nonEmpty }),
  'ai.pricing_updated': v.strictObject({ provider: nonEmpty, model: nonEmpty, inputMicrosPerMillion: nonEmpty, outputMicrosPerMillion: nonEmpty }),
  'apikey.created': v.strictObject({ prefix: nonEmpty }),
  'apikey.revoked': v.strictObject({ prefix: nonEmpty }),
  'job.retry_requested': v.strictObject({}),
  'account.factors_reset': v.strictObject({}),
  'plugin.permissions_approved': plugin,
  'form.created': form,
  'form.deleted': form,
  'form.published': v.strictObject({ versionId: nonEmpty, version: versionSchema, draftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  'form.comment_changed': v.strictObject({ commentId: nonEmpty }),
  'form.version_restored': v.strictObject({ versionId: nonEmpty, draftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }),
  'theme.created': v.strictObject({}),
  'theme.updated': v.strictObject({}),
  'theme.archived': v.strictObject({}),
  'domain.created': v.strictObject({}),
  'domain.archived': v.strictObject({}),
  'domain.verified': v.strictObject({ method: v.enum(['dns', 'http']) }),
  'domain.restored': v.strictObject({}),
  'dataset.imported': v.strictObject({
    version: v.number().int().positive(), rowCount: v.number().int().min(0).max(100_000), mode: v.enum(['replace', 'upsert']),
  }),
  'dataset.created': v.strictObject({}),
  'dataset.updated': v.strictObject({}),
  'dataset.archived': v.strictObject({}),
  'dataset.restored': v.strictObject({}),
  'webhook.created': v.strictObject({ status: v.literal('paused') }),
  'webhook.updated': v.strictObject({ status: v.enum(['active', 'paused', 'disabled']) }),
  'webhook.archived': v.strictObject({ status: v.literal('archived') }),
  'webhook.delivery_failed': v.strictObject({
    deliveryId: nonEmpty, attempt: v.number().int().min(1).max(10), status: v.number().int().min(100).max(599).nullable(),
  }),
  'webhook.redelivery_requested': v.strictObject({ deliveryId: nonEmpty, replayOf: nonEmpty }),
  'webhook.disabled': v.strictObject({ failureStreak: v.literal(10) }),
  'core.webhook_owner_notice_requested': v.strictObject({ userId: nonEmpty }),
  'link.created': accessLink,
  'link.revoked': accessLink,
  'file.uploaded': file,
  'file.scan_requested': file,
  'file.accepted': file,
  'file.rejected': file,
  'submission.created': v.strictObject({
    formId: nonEmpty, versionId: nonEmpty, number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    values: v.record(jsonData), meta: v.record(jsonData),
  }),
  'submission.deleted': v.strictObject({ formId: nonEmpty }),
  'submission.anonymized': v.strictObject({ formId: nonEmpty }),
  'submission.retention_completed': retentionCompletedEventData,
  'submission.encryption_rewritten': responseEncryptionRewrittenEventData,
  'saved_view.deleted': v.strictObject({ formId: nonEmpty, visibility: v.enum(['personal', 'shared']) }),
  'submission.status_changed': v.strictObject({ from: nonEmpty, to: nonEmpty }),
  'submission.updated': v.strictObject({ by: v.enum(['admin', 'respondent', 'system']), changedKeys: v.array(nonEmpty).min(1) }),
  'submission.assigned': v.strictObject({ assigneeId: nonEmpty.nullable() }),
  'submission.note_added': v.strictObject({ noteId: nonEmpty }),
  'submission.tagged': v.strictObject({ added: v.array(nonEmpty), removed: v.array(nonEmpty) }),
  'core.notify_team_requested': v.strictObject({
    deliveryId: notificationId, ciphertext: v.string().max(4096).regex(/^[A-Za-z0-9_-]+$/u), keyVersion: versionSchema,
  }),
  'core.notify_team_completed': v.strictObject({ deliveryId: notificationId, outcome: v.enum(['sent', 'skipped']) }),
  'core.notify_receipt_completed': v.strictObject({ outcome: v.enum(['sent', 'skipped']) }),
  'core.notify_correction_requested': v.strictObject({ correctionId: nonEmpty }),
  'core.notify_correction_completed': v.strictObject({ correctionId: nonEmpty, outcome: v.enum(['sent', 'skipped']) }),
  'gdpr.request.created': v.strictObject({ kind: v.enum(['export', 'erase']) }),
  'core.gdpr.export_requested': v.strictObject({}),
  'core.gdpr.erase_requested': v.strictObject({}),
  'gdpr.request.completed': v.strictObject({ kind: v.enum(['export', 'erase']) }),
  'legal_hold.created': legalHoldEventData,
  'legal_hold.released': legalHoldEventData,
  'core.ai_digitize_requested': v.strictObject({}),
  [dashboardReportRequestedType]: dashboardReportRequestedSchema,
  'core.export_requested': v.strictObject({}),
  'export.schedule_created': v.strictObject({ enabled: v.boolean() }),
  'export.schedule_updated': v.strictObject({ enabled: v.boolean() }),
  'export.schedule_fired': v.strictObject({ queuedCount: v.number().int().min(0).max(20), failureCode: nonEmpty.nullable() }),
  'export.completed': v.strictObject({ fileId: nonEmpty, rowCount: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }),
  'export.output_expired': expiredExportEventData,
  'document.generated': v.strictObject({ submissionId: nonEmpty, templateId: nonEmpty, fileId: nonEmpty, sha256: v.string().regex(/^[0-9a-f]{64}$/u) }),
  'document.revoked': v.strictObject({ reason: nonEmpty }),
  'core.document_render_requested': v.strictObject({}),
  'core.notify_receipt_pdf_requested': v.strictObject({ documentId: nonEmpty }),
  'core.document_bulk_requested': v.strictObject({}),
  'core.workflow.advance_requested': v.strictObject({ inputKey: nonEmpty }),
  'core.workflow.action_email_requested': v.strictObject({}),
  'core.workflow.tracking_email_requested': v.strictObject({}),
  'core.workflow.respondent_status_requested': v.strictObject({ runId: nonEmpty, status: nonEmpty, revision: nonEmpty }),
  'core.workflow.webhook_requested': v.strictObject({ runId: nonEmpty, tokenId: nonEmpty }),
  'core.workflow.slack_requested': v.strictObject({ tokenId: nonEmpty }),
  'core.workflow.teams_requested': v.strictObject({ tokenId: nonEmpty }),
  'core.workflow.classification_requested': v.strictObject({ runId: nonEmpty, tokenId: nonEmpty }),
  'core.workflow.member_digest_requested': v.strictObject({}),
  'core.workflow.member_in_app_requested': v.strictObject({ userId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u) }),
  'core.workflow.member_email_requested': v.strictObject({ userId: nonEmpty,
    notice: v.enum(['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice']) }),
  'core.workflow.step_requested': v.strictObject({ tokenId: nonEmpty, stepId: nonEmpty, retry: workflowWorkRetrySchema.exactOptional() }),
  'core.workflow.timer_requested': v.strictObject({ tokenId: nonEmpty, name: nonEmpty, at: v.iso.datetime({ offset: true }), retry: workflowWorkRetrySchema.exactOptional() }),
  'workflow.published': v.strictObject({ formId: nonEmpty, version: versionSchema }),
  'workflow.archived': v.strictObject({ formId: nonEmpty }),
  'workflow.sla.breached': v.strictObject({ dueAt: v.iso.datetime({ offset: true }) }),
  'workflow.task.reminded': v.strictObject({ runId: nonEmpty, stepId: nonEmpty, dueAt: v.iso.datetime({ offset: true }) }),
  'workflow.task.created': v.strictObject({ runId: nonEmpty, stepId: nonEmpty, reason: v.literal('escalation').exactOptional() }),
  'workflow.task.reassigned': v.strictObject({ runId: nonEmpty, stepId: nonEmpty, userId: nonEmpty }),
  'workflow.task.escalated': v.strictObject({ runId: nonEmpty, stepId: nonEmpty, decision: v.enum(['add', 'reassign']) }),
  'workflow.task.completed': v.strictObject({ runId: nonEmpty, stepId: nonEmpty, decision: nonEmpty }),
  'workflow.run.status_not_applied': v.strictObject({ submissionId: nonEmpty, status: nonEmpty }),
  'workflow.run.started': v.strictObject({ submissionId: nonEmpty }),
  'workflow.run.completed': v.strictObject({ submissionId: nonEmpty, outcome: v.enum(['completed', 'approved', 'rejected', 'cancelled']) }),
  'workflow.run.retried': v.strictObject({ submissionId: nonEmpty, stepId: nonEmpty }),
  'workflow.run.failed': v.strictObject({ submissionId: nonEmpty, outcome: nonEmpty }),
}

export class EventCatalog {
  readonly #schemas = new Map<string, Map<number, EventSchema>>(
    Object.entries(CORE_EVENTS).map(([name, schema]) => [name, new Map([[1, schema]])]),
  )

  isCoreEvent(type: string): boolean { return Object.hasOwn(CORE_EVENTS, type) }

  define(pluginId: string, name: string, version: number, schema: EventSchema): string {
    if (pluginId === 'core' || !pluginIdSchema.safeParse(pluginId).success ||
        !eventTypeSchema.safeParse(name).success || !versionSchema.safeParse(version).success) {
      throw new WfError('event.invalid_definition', 'Invalid event owner, name or version')
    }
    const type = `${pluginId}.${name}`
    const versions = this.#schemas.get(type) ?? new Map<number, EventSchema>()
    if (Object.hasOwn(CORE_EVENTS, type) || versions.has(version)) {
      throw new WfError('event.duplicate', `Event ${type} version ${version} already exists`)
    }
    versions.set(version, schema)
    this.#schemas.set(type, versions)
    return type
  }

  isOwnedBy(type: string, pluginId: string): boolean {
    return type.startsWith(`${pluginId}.`) && this.#schemas.has(type) && !Object.hasOwn(CORE_EVENTS, type)
  }

  unregisterPlugin(pluginId: string): void {
    for (const name of this.#schemas.keys()) {
      if (name.startsWith(`${pluginId}.`) && !Object.hasOwn(CORE_EVENTS, name)) this.#schemas.delete(name)
    }
  }

  parse(type: string, input: unknown, version?: number): { readonly version: number; readonly data: EventData } {
    const versions = this.#schemas.get(type)
    if (!versions) throw new WfError('event.not_defined', `Event ${type} is not defined`)
    const selected = version ?? Math.max(...versions.keys())
    const schema = versions.get(selected)
    if (!schema) throw new WfError('event.not_defined', `Event ${type} version ${selected} is not defined`)
    const result = schema.safeParse(input)
    const checked = result.success ? jsonData.safeParse(result.data) : result
    if (!checked.success) {
      throw new WfError('event.invalid_payload', `Event ${type} has an invalid payload`)
    }
    return { version: selected, data: checked.data }
  }
}
