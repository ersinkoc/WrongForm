import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { StoredRespondent } from '../respondent/session-access.js'
import { requireReceiptDocumentSource } from './receipt-source.js'
import type { ReceiptPurpose } from './receipt-source.js'
import { canQueueDocumentRender } from './render-jobs.js'
import { chooseDocumentTemplate, enqueueDocumentRender } from './render-request.js'

export async function queueRespondentReceiptDocument({ tx, authority = tx, kernel, respondent, submissionId, now, purpose, pdfWorkerRendering }: {
  readonly tx: SqlExecutor
  readonly authority?: SqlExecutor
  readonly kernel: Pick<WrongformKernel, 'events' | 'registries' | 'isCurrentPlugin' | 'requests'>
  readonly respondent: StoredRespondent
  readonly submissionId: string
  readonly now: Date
  readonly purpose: ReceiptPurpose
  readonly pdfWorkerRendering: boolean
}) {
  const { tenantId } = respondent.link
  const { id, locale } = respondent.session
  const source = await requireReceiptDocumentSource(tx, tenantId, id, submissionId, now, purpose, authority)
  try {
    const canRender = () => canQueueDocumentRender(authority, kernel, tenantId, pdfWorkerRendering)
    if (!source.defaultTemplateId && !await canRender()) return false
    const template = await chooseDocumentTemplate(tx, kernel, tenantId, source.formId, source.defaultTemplateId, source.formLocale, authority)
    if (source.defaultTemplateId && template.kind !== 'overlay' && !await canRender()) return false
    const outbox = kernel.events.outbox
    if (!outbox) throw new WfError('event.outbox_unavailable', 'Documents require a transactional outbox')
    const actor = { kind: 'respondent', id } as const
    const origin = { tenantId, actor, locale, now }
    const bound = outbox.bind(tx, { ...origin, requestId: kernel.requests.require().requestId })
    await enqueueDocumentRender(bound, { ...source, submissionId }, origin, template, purpose)
    return true
  } catch (error) {
    if (error instanceof WfError && (error.code === 'plugin.unavailable' || error.code === 'documents.not_found'
      || error.code === 'validation.document_template')) return false
    throw error
  }
}
