import { v } from '@oxog/vld'
import { submissionCorrectionIdSchema } from '@wrongform/builder-core/query'
import { digestOpaqueToken, resolveInstallationPublicUrl } from '@wrongform/kernel'
import type { EventConsumers } from '@wrongform/kernel'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { openCorrectionWorkflowReview } from '../submissions/corrections.js'
import { createSubmissionCorrectionToken } from '../submissions/submission-edit-token.js'
import type { FormEmailSender } from './form-email-delivery.js'
import type { createFormEmailRenderer } from './form-email.js'

const requested = 'core.notify_correction_requested'
const completed = 'core.notify_correction_completed'
const request = v.strictObject({ correctionId: submissionCorrectionIdSchema })
const delivery = v.strictObject({ recipient: v.email(), digest: v.string(), number: v.number().int().positive(),
  formTitle: v.string(), brandName: v.string(), settings: v.unknown(), locale: v.string(),
})

export function registerSubmissionCorrectionDelivery({ consumers, masterKey, send, render, publicUrl }: {
  readonly consumers: EventConsumers
  readonly masterKey: Uint8Array
  readonly send: FormEmailSender
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly publicUrl: string
}) {
  const base = new URL(publicUrl)
  const createToken = createSubmissionCorrectionToken(masterKey)
  return consumers.registerCore(requested, 'send-submission-correction', async (event, { transaction, signal }) => {
    const { tenantId, subject } = event
    if (!tenantId || subject.type !== 'submission') return
    const id = submissionIdSchema.parse(subject.id)
    const { correctionId } = request.parse(event.data)
    const [row] = await transaction.query(`
      SELECT s.respondent_email::text AS recipient, c.token_digest AS digest, s.number::float8 AS number,
        f.title AS "formTitle", t.name AS "brandName", t.settings,
        COALESCE(s.meta->>'locale', fv.schema #>> '{settings,defaultLocale}') AS locale
      FROM core.submission_correction_requests c
      JOIN core.submissions s ON s.tenant_id = c.tenant_id AND s.id = c.submission_id
      JOIN core.tenants t ON t.id = c.tenant_id AND t.status = 'active'
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
      JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
      JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
      WHERE c.tenant_id = $1 AND c.submission_id = $2 AND c.id = $3 AND c.completed_at IS NULL AND c.expires_at > statement_timestamp()
        AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND s.verified_email_hash IS NOT NULL AND s.respondent_email IS NOT NULL
        AND (c.workflow_task_id IS NULL OR (f.status <> 'archived' AND ${openCorrectionWorkflowReview}))
      FOR SHARE OF c
    `, [tenantId, id, correctionId])
    const token = createToken(tenantId, id, correctionId)
    if (!row || row.digest !== digestOpaqueToken(token)) {
      await transaction.emit(completed, { correctionId, outcome: 'skipped' }, { subject })
      return
    }
    const { recipient, formTitle, brandName, settings, number, locale } = delivery.parse(row)
    const { branding } = storedTenantSettings.parse(settings)
    const brand = { name: brandName, ...(branding.primary && { primary: branding.primary }) }
    const origin = await resolveInstallationPublicUrl(transaction, base)
    const editUrl = new URL('/e/' + token, origin).href
    const content = render({ template: 'form-correction', formTitle, locale, number, brand, editUrl })
    signal.throwIfAborted()
    await send({ transaction, tenantId, signal }, { template: 'form-correction', locale, to: recipient, data: {}, content })
    await transaction.emit(completed, { correctionId, outcome: 'sent' }, { subject })
  })
}
