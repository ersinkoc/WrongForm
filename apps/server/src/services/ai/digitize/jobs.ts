import { v } from '@oxog/vld'
import { approvedAiFormSchema, formIdSchema } from '@wrongform/builder-core'
import { digitizeJobProgress, digitizeJobResult, localeSchema, newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { FormScope } from '../../forms/form-access.js'
import { readDigitizeSource } from './sources.js'

const identity = v.strictObject({ kind: v.enum(['user', 'apiKey']), id: v.string().min(1) })
const mode = v.enum(['single', 'wizard'])
const workspaceAndFile = { workspaceId: workspaceIdSchema, fileId: respondentFileIdSchema }

export const digitizeJobInput = v.strictObject({ ...workspaceAndFile, locale: localeSchema, mode: mode.default('single') })
const storedJob = digitizeJobProgress.extend({ ...workspaceAndFile, result: digitizeJobResult.nullable() })
const workInput = v.strictObject({ ...workspaceAndFile, locale: localeSchema, mode, actor: identity })
export type DigitizeJobKey = { readonly tenantId: string; readonly id: string }

export async function requireCleanDigitizeSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string) {
  const source = await readDigitizeSource(tx, scope, workspaceId, fileId)
  if (source.status !== 'clean') throw new WfError('conflict.digitize_source_not_clean', 'The source PDF must pass its file scan')
  return source
}

export async function enqueueDigitizeJob(tx: OutboxTransaction, scope: FormScope, input: v.infer<typeof digitizeJobInput>) {
  const { workspaceId, fileId, mode, locale } = input
  await requireCleanDigitizeSource(tx, scope, workspaceId, fileId)
  const { tenantId, actor, now } = scope
  const id = newId('aij')
  await tx.query(`
    INSERT INTO core.ai_digitize_jobs (id, tenant_id, workspace_id, file_id, requested_by, requested_by_kind, locale, mode, created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [id, tenantId, workspaceId, fileId, actor.id, actor.kind, locale, mode, now])
  await tx.emit('core.ai_digitize_requested', {}, { subject: { type: 'ai_digitize', id } })
  return { id, status: 'queued' as const }
}

export async function readDigitizeJob(tx: SqlExecutor, scope: FormScope, id: string, includeResult = true) {
  const { tenantId, actor } = scope
  const [record] = await tx.query(`
    SELECT id, workspace_id AS "workspaceId", file_id AS "fileId", status, revision::float8 AS revision,
      processed_pages AS "processedPages", total_pages AS "totalPages", failure_code AS "failureCode", CASE WHEN $5::boolean THEN result END AS result
    FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2 AND requested_by = $3 AND requested_by_kind = $4
  `, [tenantId, id, actor.id, actor.kind, includeResult])
  if (!record) throw new WfError('ai.not_found', 'The digitization job was not found')
  const { workspaceId, fileId, ...job } = storedJob.parse(record)
  await requireCleanDigitizeSource(tx, scope, workspaceId, fileId)
  return job
}

export async function claimDigitizeJob(tx: SqlExecutor, { tenantId, id }: DigitizeJobKey, attempt: string) {
  const [record] = await tx.query(`
    UPDATE core.ai_digitize_jobs SET status = 'running', attempt_id = $3, revision = revision + 1,
      processed_pages = 0, total_pages = NULL
    WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running')
    RETURNING workspace_id AS "workspaceId", file_id AS "fileId", locale, mode,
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

const applicableJob = v.strictObject({ fileId: respondentFileIdSchema, status: digitizeJobProgress.shape.status,
  result: digitizeJobResult.nullable(), appliedFormId: formIdSchema.nullable() })

export async function readDigitizeProposalForCreation(tx: SqlExecutor, scope: FormScope, workspaceId: string, id: string) {
  const { tenantId, actor } = scope
  const [record] = await tx.query(`
    SELECT file_id AS "fileId", status, result, applied_form_id AS "appliedFormId" FROM core.ai_digitize_jobs
    WHERE tenant_id = $1 AND id = $2 AND workspace_id = $3 AND requested_by = $4 AND requested_by_kind = $5 FOR UPDATE
  `, [tenantId, id, workspaceId, actor.id, actor.kind])
  if (!record) throw new WfError('ai.not_found', 'The digitization job was not found')
  const { fileId, status, result, appliedFormId } = applicableJob.parse(record)
  if (status !== 'ready' || !result) throw new WfError('conflict.digitize_pending', 'The digitization proposal is not ready')
  if (appliedFormId) return { appliedFormId }
  await requireCleanDigitizeSource(tx, scope, workspaceId, fileId)
  const { base, transaction } = result.proposal
  return { proposal: approvedAiFormSchema.parse({ base, transaction }) }
}

export async function linkDigitizedForm(tx: SqlExecutor, scope: FormScope, { id, formId }: { readonly id: string; readonly formId: string }) {
  await tx.query(`
    UPDATE core.ai_digitize_jobs SET applied_form_id = $3
    WHERE tenant_id = $1 AND id = $2 AND status = 'ready' AND applied_form_id IS NULL
  `, [scope.tenantId, id, formId])
}
