import { v } from '@oxog/vld'
import { localeSchema, newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { FormScope } from '../../forms/form-access.js'
import { readDigitizeSource } from './sources.js'

export const digitizeJobId = v.string().regex(/^aij_[0-9A-HJKMNP-TV-Z]{26}$/u)
const identity = v.strictObject({ kind: v.enum(['user', 'apiKey']), id: v.string().min(1) })
const mode = v.enum(['single', 'wizard'])
const workspaceAndFile = { workspaceId: workspaceIdSchema, fileId: respondentFileIdSchema }

export const digitizeJobInput = v.strictObject({ ...workspaceAndFile, locale: localeSchema, mode: mode.default('single') })
export const digitizeJobAccepted = v.strictObject({ id: digitizeJobId, status: v.literal('queued') })
export const digitizeJobProgress = v.strictObject({
  id: digitizeJobId, status: v.enum(['queued', 'running', 'ready', 'failed']),
  revision: v.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  processedPages: v.number().int().min(0).max(20), totalPages: v.number().int().min(1).max(20).nullable(),
  failureCode: v.string().nullable(),
})

const storedJob = digitizeJobProgress.extend({ ...workspaceAndFile, result: v.json().nullable() })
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

export async function readDigitizeJob(tx: SqlExecutor, scope: FormScope, id: string) {
  const { tenantId, actor } = scope
  const [record] = await tx.query(`
    SELECT id, workspace_id AS "workspaceId", file_id AS "fileId", status, revision::float8 AS revision,
      processed_pages AS "processedPages", total_pages AS "totalPages", failure_code AS "failureCode", result
    FROM core.ai_digitize_jobs WHERE tenant_id = $1 AND id = $2 AND requested_by = $3 AND requested_by_kind = $4
  `, [tenantId, id, actor.id, actor.kind])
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
