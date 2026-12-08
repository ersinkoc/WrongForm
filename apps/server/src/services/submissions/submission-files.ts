import { v } from '@oxog/vld'
import type { FormSchema } from '@wrongform/builder-core'
import type { ValuePath } from '@wrongform/engine'
import { fileRefSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { checkUploadType, uploadPolicy } from '../files/upload-records.js'
import { respondentFileIdSchema, uploadFieldPathSchema } from '../files/tus-protocol.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { projectedFields } from './submission-fields.js'

type FileReference = v.infer<typeof fileRefSchema>
const fileRow = fileRefSchema.extend({ path: uploadFieldPathSchema })
const uploadTypes = new Set(['core-fields/file', 'core-fields/image', 'core-fields/signature', 'core-fields/drawing'])
export function isSubmissionFileField(type: string): boolean { return uploadTypes.has(type) }

export function hasSensitiveSubmissionFiles(schema: FormSchema): boolean {
  return Object.values(schema.nodes).some(node => node.kind === 'field' && node.sensitive && isSubmissionFileField(node.type))
}

export function visibleSubmissionFileIds(schema: FormSchema, values: Readonly<Record<string, unknown>>): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const { node, value } of projectedFields(schema, values)) {
    if (node.sensitive || !isSubmissionFileField(node.type)) continue
    for (const entry of Array.isArray(value) ? value : [value]) {
      const file = fileRefSchema.safeParse(entry)
      if (file.success) ids.add(file.data.fileId)
    }
  }
  return ids
}

function invalidFile(path: ValuePath): never {
  const code = 'validation.submission_file'
  const message = 'The attachment is no longer available for this field'
  throw new WfError(code, message, { issues: [{ code, message, path }] })
}

function includesFileReference(value: unknown): boolean {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const next = pending.pop()
    if (typeof next !== 'object' || next === null) continue
    if ('fileId' in next && fileRefSchema.safeParse(next).success) return true
    for (const nested of Object.values(next)) pending.push(nested)
  }
  return false
}

function references(respondent: StoredRespondent, values: Readonly<Record<string, unknown>>) {
  const files = new Map<string, { readonly ref: FileReference; readonly path: ValuePath }>()
  for (const { node, path, value } of projectedFields(respondent.form.schema, values)) {
    if (!isSubmissionFileField(node.type)) {
      if (includesFileReference(value)) return invalidFile(path)
      continue
    }
    if (value === null || value === undefined) continue
    const entries: readonly unknown[] = Array.isArray(value) ? value : [value]
    let policy: ReturnType<typeof uploadPolicy>
    try { policy = uploadPolicy(respondent, path) } catch { return invalidFile(path) }
    if (entries.length > policy.maxFiles) return invalidFile(path)
    for (const entry of entries) {
      const parsed = fileRefSchema.safeParse(entry)
      if (!parsed.success || !respondentFileIdSchema.safeParse(parsed.data.fileId).success || files.has(parsed.data.fileId)) return invalidFile(path)
      const ref = parsed.data
      if (ref.size > policy.maxSizeMb * 1024 ** 2) return invalidFile(path)
      try { checkUploadType(policy.accept, ref.name, ref.mime) } catch { return invalidFile(path) }
      files.set(ref.fileId, { ref, path })
    }
  }
  return files
}

export async function lockSubmissionFiles(tx: SqlExecutor, respondent: StoredRespondent, values: Readonly<Record<string, unknown>>) {
  const files = references(respondent, values)
  if (files.size === 0) return []
  const tenantId = respondent.link.tenantId
  const sessionId = respondent.session.id
  const ids = [...files.keys()]
  const rows = await tx.query(`
    SELECT f.id AS "fileId", f.name, f.mime, f.size::float8 AS size, u.metadata->'path' AS path
    FROM core.files f
    JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id AND u.owner_session_id = $2
    WHERE f.tenant_id = $1 AND f.owner_type = 'respondent_session' AND f.owner_id = $2 AND f.respondent_session_id = $2
      AND f.status IN ('quarantined', 'clean') AND f.sha256 IS NOT NULL AND u.offset_bytes = u.length AND f.id = ANY($3::text[])
    ORDER BY f.id
    FOR UPDATE OF f
  `, [tenantId, sessionId, ids])
  const stored = new Map(rows.flatMap(row => {
    const file = fileRow.safeParse(row)
    return file.success ? [[file.data.fileId, file.data] as const] : []
  }))
  for (const [id, { ref, path }] of files) {
    const record = stored.get(id)
    if (!record || record.name !== ref.name || record.mime !== ref.mime || record.size !== ref.size ||
        record.path.length !== path.length || !path.every((part, index) => record.path[index] === part)) return invalidFile(path)
  }
  return ids
}

export async function attachSubmissionFiles(tx: SqlExecutor, tenantId: string, submissionId: string, sessionId: string, files: readonly string[]) {
  if (!files.length) return
  const assigned = await tx.query('SELECT file_id FROM core.attach_submitted_files($1,$2,$3,$4::text[])', [tenantId, submissionId, sessionId, files])
  if (assigned.length !== files.length) throw new WfError('conflict.submission_file', 'The attachment changed before the response could be saved')
}

export function validateEditedSubmissionFiles(respondent: StoredRespondent, original: Readonly<Record<string, unknown>>,
  values: Readonly<Record<string, unknown>>) {
  const previous = references(respondent, original)
  for (const [id, { ref, path }] of references(respondent, values)) {
    const record = previous.get(id)
    if (!record || record.ref.name !== ref.name || record.ref.mime !== ref.mime || record.ref.size !== ref.size ||
        record.path.length !== path.length || !path.every((part, index) => record.path[index] === part)) return invalidFile(path)
  }
}
