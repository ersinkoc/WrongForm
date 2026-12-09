import { documentRenderAcceptedSchema } from '@wrongform/builder-core/query'
import { newId } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { readDocumentTemplate } from './document-template.js'
import type { ReceiptPurpose } from './receipt-source.js'
import type { WorkflowDocumentBinding } from './workflow-binding.js'

export async function chooseDocumentTemplate(tx: SqlExecutor, kernel: Parameters<typeof readDocumentTemplate>[1],
  tenantId: string, formId: string, preferred: string | null, formLocale: string | null, authority = tx) {
  const id = preferred ?? `dt_${formId.slice(4)}`
  if (!preferred) {
    const name = formLocale?.split('-')[0] === 'tr' ? 'Otomatik PDF' : 'Automatic PDF'
    const [inserted] = await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
      VALUES ($1,$2,$3,$4,'auto',1) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, tenantId, formId, name])
    if (inserted) await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
      VALUES ($1,$2,1,'{}')`, [tenantId, id])
  }
  return readDocumentTemplate(tx, kernel, tenantId, formId, id, undefined, authority)
}

export async function enqueueDocumentRender(tx: OutboxTransaction, source: {
  readonly submissionId: string; readonly workspaceId: string; readonly revision: string
  readonly templatePdfa: boolean | null; readonly tenantPdfa: boolean; readonly workflow?: WorkflowDocumentBinding
}, origin: {
  readonly tenantId: string; readonly actor: { readonly kind: 'user' | 'apiKey' | 'respondent'; readonly id: string }
  readonly locale: string; readonly now: Date
}, template: Pick<Awaited<ReturnType<typeof readDocumentTemplate>>, 'id' | 'version' | 'kind'>, receipt?: ReceiptPurpose) {
  const { tenantId, actor, locale, now } = origin
  const documentId = newId('doc')
  const fileId = newId('fil')
  const pdfa = template.kind === 'auto' && (source.templatePdfa ?? source.tenantPdfa)
  await tx.query(`INSERT INTO core.document_render_jobs (id, tenant_id, submission_id, workspace_id, revision, template_id,
    template_version, file_id, requested_by, requested_by_kind, locale, requested_at, pdfa, receipt_public, receipt_email_event_id,
    workflow_run_id, workflow_token_id, workflow_step_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
  [documentId, tenantId, source.submissionId, source.workspaceId, source.revision, template.id, template.version, fileId, actor.id, actor.kind, locale, now,
    pdfa, receipt?.publicDownload ?? false, receipt?.emailEventId ?? null,
    source.workflow?.runId ?? null, source.workflow?.tokenId ?? null, source.workflow?.stepId ?? null])
  await tx.emit('core.document_render_requested', {}, { subject: { type: 'document', id: documentId } })
  return documentRenderAcceptedSchema.parse({ id: documentId, status: 'queued' })
}
