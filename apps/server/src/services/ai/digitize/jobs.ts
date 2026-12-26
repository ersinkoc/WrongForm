import { v } from '@oxog/vld'
import { approvedAiFormSchema, formIdSchema } from '@wrongform/builder-core'
import { digitizeImageMaxPages } from '@wrongform/builder-core/query'
import { digitizeJobProgress, digitizeJobResult, localeSchema, newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { FormScope } from '../../forms/form-access.js'
import { requireCleanDigitizeImages } from './image-sources.js'
import { readDigitizeDocxSource, readDigitizeSource } from './sources.js'

const identity = v.strictObject({ kind: v.enum(['user', 'apiKey']), id: v.string().min(1) })
const mode = v.enum(['single', 'wizard'])
const sourceKind = v.enum(['pdf', 'images', 'docx'])
const sourceFields = { fileId: respondentFileIdSchema, sourceKind }
const imageIds = v.array(respondentFileIdSchema).min(1).max(digitizeImageMaxPages)
  .refine(ids => new Set(ids).size === ids.length, 'Choose each scanned page only once.')
const jobInputFields = { workspaceId: workspaceIdSchema, locale: localeSchema, mode: mode.default('single') }
export const digitizeJobInput = v.union([
  v.strictObject({ ...jobInputFields, fileId: respondentFileIdSchema }),
  v.strictObject({ ...jobInputFields, imageIds }),
  v.strictObject({ ...jobInputFields, docxId: respondentFileIdSchema }),
])
const storedJob = digitizeJobProgress.extend({ workspaceId: workspaceIdSchema, ...sourceFields, result: digitizeJobResult.nullable() })
const workInput = v.strictObject({ workspaceId: workspaceIdSchema, ...sourceFields, locale: localeSchema, mode, actor: identity })
const imagePage = v.strictObject({ fileId: respondentFileIdSchema, position: v.number().int().min(1).max(digitizeImageMaxPages) })
export type DigitizeJobKey = { readonly tenantId: string; readonly id: string }

export async function requireCleanDigitizeSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string, authority = tx) {
  const source = await readDigitizeSource(tx, scope, workspaceId, fileId, authority)
  if (source.status !== 'clean') throw new WfError('conflict.digitize_source_not_clean', 'The source PDF must pass its file scan')
  return source
}

async function requireCleanDocxSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string, authority = tx) {
  const source = await readDigitizeDocxSource(tx, scope, workspaceId, fileId, authority)
  if (source.status !== 'clean') throw new WfError('conflict.digitize_source_not_clean', 'The source DOCX must pass its file scan')
  return source
}

export async function requireDigitizeJobSources(tx: SqlExecutor, scope: FormScope, workspaceId: string, id: string,
  job: { fileId: string; sourceKind: v.infer<typeof sourceKind> }, authority = tx) {
  if (job.sourceKind === 'pdf') {
    return { kind: 'pdf' as const, file: await requireCleanDigitizeSource(tx, scope, workspaceId, job.fileId, authority) }
  }
  if (job.sourceKind === 'docx') {
    return { kind: 'docx' as const, file: await requireCleanDocxSource(tx, scope, workspaceId, job.fileId, authority) }
  }
  const rows = await tx.query(`SELECT file_id AS "fileId", position FROM core.ai_digitize_image_pages
    WHERE tenant_id = $1 AND job_id = $2 ORDER BY position`, [scope.tenantId, id])
  const pages = rows.map(row => imagePage.parse(row))
  if (pages[0]?.fileId !== job.fileId || pages.some(({ position }, index) => position !== index + 1)) {
    throw new WfError('documents.not_found', 'The ordered digitization sources were not found')
  }
  return { kind: 'images' as const, files: await requireCleanDigitizeImages(tx, scope, workspaceId, pages.map(({ fileId }) => fileId), authority) }
}

export async function enqueueDigitizeJob(tx: OutboxTransaction, scope: FormScope, input: v.infer<typeof digitizeJobInput>, authority: SqlExecutor = tx) {
  const { workspaceId, mode, locale } = input
  const scans = 'imageIds' in input ? input.imageIds : undefined
  const kind = 'docxId' in input ? 'docx' : scans ? 'images' : 'pdf'
  const fileId = 'docxId' in input ? input.docxId : 'fileId' in input ? input.fileId : scans?.[0]
  if (!fileId) throw new WfError('validation.digitize_source', 'Select a PDF or at least one scanned page')
  if (scans) await requireCleanDigitizeImages(tx, scope, workspaceId, scans, authority)
  else if (kind === 'docx') await requireCleanDocxSource(tx, scope, workspaceId, fileId, authority)
  else await requireCleanDigitizeSource(tx, scope, workspaceId, fileId, authority)
  const { tenantId, actor, now } = scope
  const id = newId('aij')
  await tx.query(`
    INSERT INTO core.ai_digitize_jobs (id, tenant_id, workspace_id, file_id, requested_by, requested_by_kind, locale, mode, created_at, source_kind)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
  `, [id, tenantId, workspaceId, fileId, actor.id, actor.kind, locale, mode, now, kind])
  if (scans) {
    await tx.query(`INSERT INTO core.ai_digitize_image_pages (tenant_id, job_id, file_id, position)
      SELECT $1, $2, file_id, position FROM unnest($3::text[]) WITH ORDINALITY AS pages(file_id, position)`, [tenantId, id, scans])
  }
  await tx.emit('core.ai_digitize_requested', {}, { subject: { type: 'ai_digitize', id } })
  return { id, status: 'queued' as const }
}

export async function readDigitizeJob(tx: SqlExecutor, scope: FormScope, id: string, includeResult = true, authority = tx) {
  const { tenantId, actor } = scope
  const [record] = await tx.query(`
    SELECT id, workspace_id AS "workspaceId", file_id AS "fileId", source_kind AS "sourceKind", status, revision::float8 AS revision,
      processed_pages AS "processedPages", total_pages AS "totalPages", failure_code AS "failureCode", CASE WHEN $5::boolean THEN result END AS result
    FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2 AND requested_by = $3 AND requested_by_kind = $4
  `, [tenantId, id, actor.id, actor.kind, includeResult])
  if (!record) throw new WfError('ai.not_found', 'The digitization job was not found')
  const { workspaceId, fileId, sourceKind, ...job } = storedJob.parse(record)
  await requireDigitizeJobSources(tx, scope, workspaceId, id, { fileId, sourceKind }, authority)
  return job
}

export async function claimDigitizeJob(tx: SqlExecutor, { tenantId, id }: DigitizeJobKey, attempt: string) {
  const [record] = await tx.query(`
    UPDATE core.ai_digitize_jobs SET status = 'running', attempt_id = $3, revision = revision + 1,
      processed_pages = 0, total_pages = NULL
    WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')
    RETURNING workspace_id AS "workspaceId", file_id AS "fileId", source_kind AS "sourceKind", locale, mode,
      jsonb_build_object('kind', requested_by_kind, 'id', requested_by) AS actor
  `, [tenantId, id, attempt])
  return record && workInput.parse(record)
}

export async function writeDigitizeProgress(tx: SqlExecutor, { tenantId, id }: DigitizeJobKey, attempt: string, page: number, total: number) {
  const rows = await tx.query(`
    UPDATE core.ai_digitize_jobs SET processed_pages = $4, total_pages = $5, revision = revision + 1
    WHERE tenant_id = $1 AND id = $2 AND status = 'running' AND attempt_id = $3
      AND processed_pages = $4 - 1 AND (total_pages IS NULL OR total_pages = $5) RETURNING id
  `, [tenantId, id, attempt, page, total])
  return rows.length !== 0
}

const applicableJob = v.strictObject({ ...sourceFields, status: digitizeJobProgress.shape.status,
  result: digitizeJobResult.nullable(), appliedFormId: formIdSchema.nullable() })

export async function readDigitizeProposalForCreation(tx: SqlExecutor, scope: FormScope, workspaceId: string, id: string, authority: SqlExecutor = tx) {
  const { tenantId, actor } = scope
  const [record] = await tx.query(`
    SELECT file_id AS "fileId", source_kind AS "sourceKind", status, result, applied_form_id AS "appliedFormId" FROM core.ai_digitize_jobs
    WHERE tenant_id = $1 AND id = $2 AND workspace_id = $3 AND requested_by = $4 AND requested_by_kind = $5 FOR UPDATE
  `, [tenantId, id, workspaceId, actor.id, actor.kind])
  if (!record) throw new WfError('ai.not_found', 'The digitization job was not found')
  const { fileId, sourceKind, status, result, appliedFormId } = applicableJob.parse(record)
  if (status !== 'ready' || !result) throw new WfError('conflict.digitize_pending', 'The digitization proposal is not ready')
  if (appliedFormId) return { appliedFormId }
  await requireDigitizeJobSources(tx, scope, workspaceId, id, { fileId, sourceKind }, authority)
  const { base, transaction } = result.proposal
  return { proposal: approvedAiFormSchema.parse({ base, transaction }) }
}

export async function linkDigitizedForm(tx: SqlExecutor, scope: FormScope, { id, formId }: { readonly id: string; readonly formId: string }) {
  await tx.query(`
    UPDATE core.ai_digitize_jobs SET applied_form_id = $3
    WHERE tenant_id = $1 AND id = $2 AND status = 'ready' AND applied_form_id IS NULL
  `, [scope.tenantId, id, formId])
}
