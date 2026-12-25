import { v } from '@oxog/vld'
import { responseDocumentIdSchema } from '@wrongform/builder-core/query'
import { digestOpaqueToken, eventEnvelopeSchema, maxEmailPdfBytes, resolveInstallationPublicUrl, WfError } from '@wrongform/kernel'
import type { EventConsumers, InstallationKeySource, SqlExecutor, TransactionalEventHandler, WrongformKernel } from '@wrongform/kernel'
import { hiddenFromRespondent } from '../builder-catalog/contributions.js'
import { isDocumentPdf } from '../documents/pdf-bytes.js'
import { verifyAttachment } from '../exports/attachments.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { createTrackingAuthorization } from '../workflow/tracking-authorization.js'
import { createSubmissionTrackingToken } from '../submissions/submission-edit-token.js'
import type { FormEmailSender } from './form-email-delivery.js'
import type { createFormEmailRenderer } from './form-email.js'
import { loadSubmissionNotification, notificationAnswers } from './notification-source.js'
import { createProtectedReceiptContact } from './protected-receipt-contact.js'
import { receiptRecipient } from './receipt-recipient.js'

const pdfRequest = v.strictObject({ documentId: responseDocumentIdSchema })
const trackingSource = v.strictObject({ sessionId: v.string(), digest: v.string() })
const storedPdf = v.strictObject({
  fileId: respondentFileIdSchema, name: v.string(), adapter: v.string(), storageKey: v.string(),
  size: v.number().int().positive().max(maxEmailPdfBytes), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
type Delivery = Parameters<TransactionalEventHandler>[1]
type Origin = { readonly tenantId: string; readonly submissionId: string; readonly eventId: string }

async function loadReceiptPdf(storage: UploadStorageSelection, { transaction, signal }: Delivery, origin: Origin, documentId: string, address: string) {
  const { tenantId, submissionId, eventId } = origin
  const [stored] = await transaction.query(`
    SELECT f.id AS "fileId", f.adapter, f.storage_key AS "storageKey", f.name, f.size::float8 AS size, f.sha256
    FROM core.document_render_jobs j
    JOIN core.documents d ON d.tenant_id = j.tenant_id AND d.id = j.id AND d.file_id = j.file_id
      AND d.submission_id = j.submission_id AND d.revoked_at IS NULL
    JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
      AND f.status = 'clean' AND f.sha256 = d.sha256 AND f.mime = 'application/pdf'
    JOIN core.submissions s ON s.tenant_id = j.tenant_id AND s.id = j.submission_id
      AND s.session_id = j.requested_by AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    JOIN core.respondent_sessions r ON r.tenant_id = s.tenant_id AND r.id = s.session_id
      AND r.form_id = s.form_id AND r.form_version_id = s.form_version_id AND lower(r.verified->>'email') = lower($6)
    WHERE j.tenant_id = $1 AND j.submission_id = $2 AND j.receipt_email_event_id = $3 AND j.id = $4
      AND j.requested_by_kind = 'respondent' AND j.status = 'ready' AND f.size BETWEEN 1 AND $5
    FOR SHARE OF d, f, s, r
  `, [tenantId, submissionId, eventId, documentId, maxEmailPdfBytes, address])
  if (!stored) return
  const file = storedPdf.parse(stored)
  const driver = uploadStorageFor(storage, file.adapter)?.driver
  if (!driver) return
  signal.throwIfAborted()
  try {
    if ((await driver.head(file.storageKey))?.size !== file.size) return
    const verified = verifyAttachment(await driver.get(file.storageKey), file, signal)
    const bytes = new Uint8Array(await new Response(verified).arrayBuffer())
    if (isDocumentPdf(bytes)) return { fileId: file.fileId, pdf: { filename: file.name, bytes } }
  } catch {
    signal.throwIfAborted()
  }
}

export function registerSubmissionReceiptDelivery({ consumers, send, render, storage, tracking, registries, masterKey = tracking?.masterKey }: {
  readonly consumers: EventConsumers
  readonly send: FormEmailSender
  readonly render: Awaited<ReturnType<typeof createFormEmailRenderer>>
  readonly storage?: UploadStorageSelection
  /** Finds the fields that respondents must not see. */
  readonly registries: WrongformKernel['registries']
  readonly masterKey?: InstallationKeySource
  readonly tracking?: { readonly masterKey: InstallationKeySource; readonly publicUrl: string }
}) {
  const isHidden = hiddenFromRespondent(registries)
  const receiptContact = masterKey && createProtectedReceiptContact(masterKey)
  const trackingTokenFor = tracking && createSubmissionTrackingToken(tracking.masterKey)
  const trackingAuthorization = tracking && createTrackingAuthorization(tracking.masterKey)
  const trackingOrigin = tracking && new URL(tracking.publicUrl)

  async function trackingLink(tx: Delivery['transaction'], tenantId: string, submissionId: string, formId: string, authority: SqlExecutor) {
    if (!trackingTokenFor || !trackingAuthorization || !trackingOrigin) return
    const [tracked] = await tx.query(`SELECT s.session_id AS "sessionId", s.tracking_token_hash AS digest FROM core.submissions s
      JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.status = 'published' AND f.deleted_at IS NULL
      WHERE s.tenant_id = $1 AND s.id = $2 AND s.form_id = $3 AND s.session_id IS NOT NULL AND s.tracking_token_hash IS NOT NULL
        AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
        AND EXISTS (SELECT 1 FROM core.workflows workflow JOIN core.workflow_versions version
          ON version.tenant_id = workflow.tenant_id AND version.workflow_id = workflow.id AND version.version = workflow.current_version
          WHERE workflow.tenant_id = s.tenant_id AND workflow.form_id = s.form_id AND workflow.status = 'published'
            AND version.definition #> '{settings,tracking,enabled}' = 'true'::jsonb)`, [tenantId, submissionId, formId])
    if (!tracked) return
    const { sessionId, digest } = trackingSource.parse(tracked)
    const token = trackingTokenFor(tenantId, sessionId, submissionId)
    if (digestOpaqueToken(token) !== digest) return
    const origin = await resolveInstallationPublicUrl(authority, trackingOrigin)
    return new URL('/s/status#' + trackingAuthorization.email(token, new Date()), origin).href
  }

  async function deliver(origin: Origin, input: unknown, delivery: Delivery, documentId?: string) {
    const { transaction, signal, auditTransaction: authority = transaction } = delivery
    const { tenantId, submissionId, eventId } = origin
    const stored = await loadSubmissionNotification(transaction, tenantId, submissionId, input, authority)
    if (!stored) return
    const { schema, values, brand } = stored
    const original = receiptRecipient(schema, values, stored.respondentEmail, stored.verifiedEmail)
    if (!original) return
    const { emailKey } = original.settings
    const address = emailKey === undefined || values[emailKey] === '[encrypted]'
      ? await receiptContact?.read(transaction, tenantId, submissionId, authority) : undefined
    const recipient = address ? { ...original, address, verified: stored.verifiedEmail?.toLowerCase() === address.toLowerCase() } : original
    const subject = { type: 'submission', id: submissionId }
    if (!recipient.address) {
      await transaction.emit('core.notify_receipt_completed', { outcome: 'skipped' }, { subject })
      return
    }
    if (stored.tenantStatus !== 'active') throw new WfError('tenant.suspended', 'The tenant is suspended')
    if (!documentId && recipient.settings.includePdf) {
      const [pending] = await transaction.query(`SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND submission_id = $2
        AND receipt_email_event_id = $3 AND requested_by_kind = 'respondent'`, [tenantId, submissionId, eventId])
      if (pending) return
    }
    const locale = stored.locale ?? schema.settings.defaultLocale
    const answers = recipient.settings.includeAnswers && recipient.verified ? notificationAnswers(schema, values, locale, isHidden) : []
    const attachment = documentId && storage && recipient.verified && recipient.settings.includePdf
      ? await loadReceiptPdf(storage, delivery, origin, documentId, recipient.address) : undefined
    const trackingUrl = recipient.verified ? await trackingLink(transaction, tenantId, submissionId, stored.formId, authority) : undefined
    const content = render({ template: 'form-receipt', formTitle: stored.formTitle, number: stored.number, locale, brand, answers,
      ...(trackingUrl && { trackingUrl }) })
    signal.throwIfAborted()
    await send({ transaction: authority, tenantId, signal }, { template: 'form-receipt', locale, to: recipient.address, data: {}, content,
      ...(attachment && { attachments: [attachment] }) })
    await transaction.emit('core.notify_receipt_completed', { outcome: 'sent' }, { subject })
  }

  consumers.registerCore('core.notify_receipt_pdf_requested', 'send-submission-receipt-pdf', async (event, delivery) => {
    if (!event.tenantId || !event.causationId || event.subject.type !== 'submission') return
    const { documentId } = pdfRequest.parse(event.data)
    const origin = { tenantId: event.tenantId, submissionId: event.subject.id, eventId: event.causationId }
    const [original] = await delivery.transaction.query(`
      SELECT e.payload FROM core.outbox e JOIN core.document_render_jobs j ON j.tenant_id = e.tenant_id AND j.receipt_email_event_id = e.id
      WHERE e.tenant_id = $1 AND e.id = $2 AND e.type = 'submission.created' AND e.payload#>>'{subject,id}' = $3
        AND j.submission_id = $3 AND j.id = $4 AND j.requested_by_kind = 'respondent' AND j.status IN ('ready', 'failed')
    `, [origin.tenantId, origin.eventId, origin.submissionId, documentId])
    if (!original) return
    await deliver(origin, eventEnvelopeSchema.parse(original.payload).data, delivery, documentId)
  })

  return consumers.registerCore('submission.created', 'send-submission-receipt', async (event, delivery) => {
    if (!event.tenantId || event.subject.type !== 'submission') return
    await deliver({ tenantId: event.tenantId, submissionId: event.subject.id, eventId: event.id }, event.data, delivery)
  })
}
