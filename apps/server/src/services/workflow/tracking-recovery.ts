import { v } from '@oxog/vld'
import { digestOpaqueToken, opaqueTokenSchema, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type {
  DatabasePools, EventConsumers, InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel,
} from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute } from '../../http/json.js'
import type { createFormEmailRenderer } from '../notify/form-email.js'
import type { FormEmailSender } from '../notify/form-email-delivery.js'
import { createVerifiedResponseRecipient, verifiedResponseRecipientColumns } from '../notify/verified-response-recipient.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { createSubmissionTrackingToken } from '../submissions/submission-edit-token.js'
import { createTrackingAuthorization } from './tracking-authorization.js'
import { locateTrackingTenant, registerTrackingLocation } from './tracking-location.js'

const source = verifiedResponseRecipientColumns.extend({
  id: v.string(), workspaceId: v.string(), digest: v.string(), locale: v.string(), formTitle: v.string(),
  number: v.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number),
})

async function readRecipient(tx: SqlExecutor, authority: SqlExecutor, tenantId: string,
  column: 'id' | 'tracking_token_hash', value: string, resolve: ReturnType<typeof createVerifiedResponseRecipient>) {
  const [stored] = await tx.query(`
    SELECT response.id, response.respondent_email::text AS recipient, response.verified_email_hash AS "verifiedEmailHash",
      session.verified->'email' AS "verifiedEmail", response.form_id AS "formId", response.form_version_id AS "versionId",
      response.session_id AS "sessionId", response.tracking_token_hash AS digest, response.number::text AS number,
      session.locale, form.title AS "formTitle", form.workspace_id AS "workspaceId"
    FROM core.submissions response
    JOIN core.forms form ON form.tenant_id = response.tenant_id AND form.id = response.form_id
      AND form.status = 'published' AND form.deleted_at IS NULL
    JOIN core.workspaces workspace ON workspace.tenant_id = form.tenant_id AND workspace.id = form.workspace_id
      AND workspace.archived_at IS NULL
    JOIN core.form_versions original ON original.tenant_id = response.tenant_id AND original.form_id = response.form_id
      AND original.id = response.form_version_id
    JOIN core.form_versions published ON published.tenant_id = form.tenant_id AND published.form_id = form.id
      AND published.id = form.current_version_id
    JOIN core.respondent_sessions session ON session.tenant_id = response.tenant_id AND session.id = response.session_id
      AND session.form_id = response.form_id AND session.form_version_id = response.form_version_id
      AND (lower(session.verified->>'email') = lower(response.respondent_email)
        OR (response.respondent_email IS NULL AND jsonb_typeof(session.verified->'email') = 'object'))
    WHERE response.tenant_id = $1 AND response.${column} = $2 AND response.tracking_token_hash IS NOT NULL
      AND response.verified_email_hash IS NOT NULL AND response.deleted_at IS NULL AND response.anonymized_at IS NULL
      AND EXISTS (
        SELECT 1 FROM core.workflows workflow JOIN core.workflow_versions version
          ON version.tenant_id = workflow.tenant_id AND version.workflow_id = workflow.id AND version.version = workflow.current_version
        WHERE workflow.tenant_id = response.tenant_id AND workflow.form_id = response.form_id AND workflow.status = 'published'
          AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
          AND ((original.schema #> '{settings,notifications,respondentReceipt,enabled}' = 'true'::jsonb
              AND published.schema #> '{settings,notifications,respondentReceipt,enabled}' = 'true'::jsonb)
            OR (version.definition #> '{settings,tracking,notifyStatus}' = 'true'::jsonb AND EXISTS (
              SELECT 1 FROM core.workflow_runs run JOIN core.workflow_versions started
                ON started.tenant_id = run.tenant_id AND started.workflow_id = run.workflow_id AND started.version = run.workflow_version
              WHERE run.tenant_id = response.tenant_id AND run.submission_id = response.id AND run.workflow_id = workflow.id
                AND run.status <> 'cancelled' AND started.definition #> '{settings,tracking,enabled}' = 'true'::jsonb
                AND started.definition #> '{settings,tracking,notifyStatus}' = 'true'::jsonb
            )))
      )
  `, [tenantId, value])
  if (!stored) return
  const response = source.parse(stored)
  const [organization] = await authority.query(`
    SELECT tenant.name, tenant.settings FROM core.tenants tenant JOIN core.workspaces workspace
      ON workspace.tenant_id = tenant.id AND workspace.id = $2 AND workspace.archived_at IS NULL
    WHERE tenant.id = $1 AND tenant.status = 'active' FOR SHARE OF tenant, workspace
  `, [tenantId, response.workspaceId])
  if (!organization) return
  const recipient = await resolve(authority, tenantId, response)
  return recipient ? { response, recipient, organization } : undefined
}

interface TrackingRecoveryKeys {
  readonly masterKey: InstallationKeySource
  readonly contactKeys?: Pick<ContactKeys, 'forVersion'>
}

export function createWorkflowTrackingRecoveryRoute({ database, kernel, masterKey, contactKeys, content, transport = 'path' }: TrackingRecoveryKeys & {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests'>
  readonly content?: Pick<TenantContentRouter, 'write'>
  readonly transport?: 'path' | 'header'
}) {
  const resolve = createVerifiedResponseRecipient(masterKey, contactKeys)
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Tracking recovery requires a transactional outbox')
  const windowMs = 3_600_000
  const legacy = transport === 'path'
  return jsonBodyRoute({
    path: legacy ? '/api/public/v1/tracking/{token}/refresh' : '/api/public/v1/response-status/refresh',
    method: 'post', operationId: legacy ? 'refreshWorkflowTracking' : 'refreshResponseStatus',
    summary: legacy ? 'Request another email tracking link' : 'Request another email tracking link using its locator as a Bearer credential',
    parameters: legacy ? [{ in: 'path', name: 'token', required: true, schema: v.string() }] : [],
    body: v.strictObject({}), maxBodyBytes: 512,
    rateLimit: ({ clientIp }) => ({ namespace: 'tracking-recovery-ip', subject: clientIp ?? 'unavailable', limit: 30, windowMs }),
    responses: { 204: { description: 'Recovery request accepted' }, 429: { description: 'Too many recovery requests' } },
  }, async ({ params, request, customDomain, consumeRateLimit, requestId }) => {
    const credential = legacy ? params.token : /^Bearer ([^\s,]+)$/iu.exec(request.headers.get('authorization') ?? '')?.[1]
    const locator = opaqueTokenSchema.safeParse(credential).data
    if (locator) {
      const digest = digestOpaqueToken(locator)
      const tenantId = await database.withPlatform('tenancy', sql =>
        locateTrackingTenant(sql, locator, digest, customDomain?.tenantId ?? null, content !== undefined))
      if (tenantId) {
        const origin = { tenantId, requestId, now: kernel.requests.require().now, actor: { kind: 'system' } as const }
        await outbox.transaction(origin, async authority => {
          const recover = async (tx: SqlExecutor) => {
            const selected = await readRecipient(tx, authority, tenantId, 'tracking_token_hash', digest, resolve)
            if (!selected) return
            const { response, recipient } = selected
            await consumeRateLimit({ namespace: 'tracking-recovery-response', subject: response.id, limit: 3, windowMs })
            await consumeRateLimit({ namespace: 'tracking-recovery-recipient', subject: recipient.toLowerCase(), limit: 3, windowMs })
            await outbox.bind(tx, origin).emit('core.workflow.tracking_email_requested', {}, { subject: { type: 'submission', id: response.id } })
          }
          if (content) await content.write(tenantId, authority, recover)
          else await recover(authority)
        })
      }
    }
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
  })
}

export function registerWorkflowTrackingRecovery({ consumers, masterKey, contactKeys, publicUrl, render, send }: TrackingRecoveryKeys & {
  readonly consumers: EventConsumers
  readonly publicUrl: string
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly send: FormEmailSender
}) {
  const base = new URL(publicUrl)
  const locatorFor = createSubmissionTrackingToken(masterKey)
  const authorization = createTrackingAuthorization(masterKey)
  const resolve = createVerifiedResponseRecipient(masterKey, contactKeys)
  return consumers.registerCore('core.workflow.tracking_email_requested', 'send-workflow-tracking-link', async (event, {
    transaction, signal, auditTransaction: authority = transaction,
  }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'submission') return
    const selected = await readRecipient(transaction, authority, tenantId, 'id', subject.id, resolve)
    if (!selected?.response.sessionId) return
    const { recipient, response, organization } = selected
    const locator = locatorFor(tenantId, selected.response.sessionId, response.id)
    if (digestOpaqueToken(locator) !== response.digest) return
    const { name, settings } = v.strictObject({ name: v.string(), settings: v.unknown() }).parse(organization)
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name, ...(branding.primary && { primary: branding.primary }) }
    if (transaction !== authority) await registerTrackingLocation(authority, tenantId, locator)
    const origin = await resolveInstallationPublicUrl(authority, base)
    const { locale, formTitle, number } = response
    const content = render({ template: 'workflow-tracking', formTitle, number, locale, brand,
      trackingUrl: new URL('/s/status#' + authorization.email(locator, new Date()), origin).href })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'workflow-tracking', locale, to: recipient, data: {}, content })
  })
}
