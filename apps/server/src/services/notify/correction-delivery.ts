import { v } from '@oxog/vld'
import { submissionCorrectionIdSchema } from '@wrongform/builder-core/query'
import { createOpaqueToken, digestOpaqueToken, resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers, InstallationKeySource } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { openCorrectionWorkflowReview } from '../submissions/corrections.js'
import { registerEditLocation } from '../submissions/edit-location.js'
import { createSubmissionCorrectionProof, createSubmissionCorrectionToken } from '../submissions/submission-edit-token.js'
import { hasVerifiedResponseEmail } from '../submissions/verified-email.js'
import { createVerifiedResponseRecipient, verifiedResponseRecipientColumns } from './verified-response-recipient.js'
import type { FormEmailSender } from './form-email-delivery.js'
import type { createFormEmailRenderer } from './form-email.js'

const requested = 'core.notify_correction_requested'
const completed = 'core.notify_correction_completed'
const request = v.strictObject({ correctionId: submissionCorrectionIdSchema })
const delivery = verifiedResponseRecipientColumns.extend({ digest: v.string(), number: v.number().int().positive(),
  formTitle: v.string(), workspaceId: v.string(), locale: v.string(),
})

export function registerSubmissionCorrectionDelivery({ consumers, masterKey, send, render, publicUrl, contactKeys }: {
  readonly consumers: EventConsumers
  readonly masterKey: InstallationKeySource
  readonly send: FormEmailSender
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly publicUrl: string
  readonly contactKeys?: Pick<ContactKeys, 'forVersion'>
}) {
  const base = new URL(publicUrl)
  const createToken = createSubmissionCorrectionToken(masterKey)
  const createProof = createSubmissionCorrectionProof(masterKey)
  const resolveRecipient = createVerifiedResponseRecipient(masterKey, contactKeys)
  return consumers.registerCore(requested, 'send-submission-correction', async (event, { transaction, signal, auditTransaction: authority = transaction }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'submission') return
    const id = submissionIdSchema.parse(subject.id)
    const { correctionId } = request.parse(event.data)
    const [row] = await transaction.query(`
      SELECT s.respondent_email::text AS recipient, s.verified_email_hash AS "verifiedEmailHash", original.verified->'email' AS "verifiedEmail",
        s.form_id AS "formId", s.form_version_id AS "versionId", s.session_id AS "sessionId", c.token_digest AS digest, s.number::float8 AS number,
        f.title AS "formTitle", f.workspace_id AS "workspaceId",
        COALESCE(s.meta->>'locale', fv.schema #>> '{settings,defaultLocale}') AS locale
      FROM core.submission_correction_requests c
      JOIN core.submissions s ON s.tenant_id = c.tenant_id AND s.id = c.submission_id
      JOIN core.tenants t ON t.id = c.tenant_id AND t.status = 'active'
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
      JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
      JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
      LEFT JOIN core.respondent_sessions original ON original.tenant_id = s.tenant_id AND original.form_id = s.form_id
        AND original.form_version_id = s.form_version_id AND original.id = s.session_id
      WHERE c.tenant_id = $1 AND c.submission_id = $2 AND c.id = $3 AND c.completed_at IS NULL AND c.expires_at > statement_timestamp()
        AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND (${hasVerifiedResponseEmail})
        AND (c.workflow_task_id IS NULL OR (f.status <> 'archived' AND ${openCorrectionWorkflowReview}))
      FOR UPDATE OF c
    `, [tenantId, id, correctionId])
    const token = createToken(tenantId, id, correctionId)
    if (!row || row.digest !== digestOpaqueToken(token)) {
      await transaction.emit(completed, { correctionId, outcome: 'skipped' }, { subject })
      return
    }
    const record = delivery.parse(row)
    const { formTitle, workspaceId, number, locale } = record
    const [organization] = await authority.query(`SELECT t.name, t.settings FROM core.tenants t
      JOIN core.workspaces w ON w.tenant_id = t.id AND w.id = $2 AND w.archived_at IS NULL
      WHERE t.id = $1 AND t.status = 'active' FOR SHARE OF t, w`, [tenantId, workspaceId])
    const recipient = organization && await resolveRecipient(authority, tenantId, record)
    if (!recipient) {
      await transaction.emit(completed, { correctionId, outcome: 'skipped' }, { subject })
      return
    }
    const { name, settings } = v.strictObject({ name: v.string(), settings: v.unknown() }).parse(organization)
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(authority, base)
    const [active] = await transaction.query(`
      SELECT authorization_nonce AS nonce, editor_digest AS editor,
        COALESCE(authorization_expires_at > clock_timestamp(), false) AS active
      FROM core.submission_correction_requests
      WHERE tenant_id = $1 AND id = $2 AND expires_at > clock_timestamp()
    `, [tenantId, correctionId])
    if (!active || (active.active === true && active.editor !== null)) {
      await transaction.emit(completed, { correctionId, outcome: 'skipped' }, { subject })
      return
    }
    const reuse = active.active === true && typeof active.nonce === 'string'
    const nonce = reuse ? v.string().parse(active.nonce) : createOpaqueToken()
    const emailToken = token + '.' + createProof(token, nonce)
    if (!reuse) {
      const [issued] = await transaction.query(`
        UPDATE core.submission_correction_requests
        SET authorization_nonce = $3, authorization_digest = $4, editor_digest = NULL,
          authorization_expires_at = LEAST(expires_at, clock_timestamp() + interval '10 minutes')
        WHERE tenant_id = $1 AND id = $2 AND completed_at IS NULL AND expires_at > clock_timestamp()
        RETURNING id
      `, [tenantId, correctionId, nonce, digestOpaqueToken(emailToken)])
      if (!issued) {
        await transaction.emit(completed, { correctionId, outcome: 'skipped' }, { subject })
        return
      }
    }
    if (transaction !== authority) await registerEditLocation(authority, tenantId, token)
    const editUrl = new URL('/e/review#' + emailToken, origin).href
    const content = render({ template: 'form-correction', formTitle, locale, number, brand, editUrl })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'form-correction', locale, to: recipient, data: {}, content })
    await transaction.emit(completed, { correctionId, outcome: 'sent' }, { subject })
  })
}
