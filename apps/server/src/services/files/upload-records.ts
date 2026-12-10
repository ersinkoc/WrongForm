import { v } from '@oxog/vld'
import { newId, WfError, type SqlExecutor, type StorageDriver } from '@wrongform/kernel'
import { publishedFieldAtPath } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { requireStorageCapacity } from '../tenancy/tenant-usage.js'
import { maxUploadSize, TusProtocolError, uploadFieldPathSchema, type parseTusCreation } from './tus-protocol.js'

type Creation = Omit<ReturnType<typeof parseTusCreation>, 'contentLength'>
export interface UploadStorage {
  readonly name: string
  readonly driver: StorageDriver & Required<Pick<StorageDriver, 'append'>>
}

export interface UploadStorageSelection extends UploadStorage {
  readonly additional?: ReadonlyMap<string, UploadStorage>
}

export function uploadStorageFor(selection: UploadStorageSelection, adapter: string): UploadStorage | undefined {
  return adapter === selection.name ? selection : selection.additional?.get(adapter)
}

export function uploadStorageNames(selection: UploadStorageSelection): string[] {
  return [selection.name, ...selection.additional?.keys() ?? []]
}

const decimal = v.string().regex(/^\d+$/u).transform(Number)
const sizeSchema = v.number().int().min(0).max(maxUploadSize)
export const uploadIdSchema = v.string().regex(/^upl_[0-9A-HJKMNP-TV-Z]{26}$/u)
const fileStateSchema = v.enum(['uploading', 'quarantined', 'clean', 'rejected', 'deleted'])
const uploadRecordSchema = v.strictObject({
  id: uploadIdSchema, fileId: v.string(), adapter: v.string(), storageKey: v.string(), name: v.string(), mime: v.string(),
  size: sizeSchema, length: sizeSchema, offset: sizeSchema, expiresAt: v.date(), status: fileStateSchema, metadata: v.record(v.unknown()),
  scanPending: v.boolean(),
})
export type UploadRecord = v.infer<typeof uploadRecordSchema>

const uploadFieldProps = v.object({
  maxSizeMb: v.number().positive().default(10), maxFiles: v.number().int().positive().default(1),
  accept: v.array(v.string().trim().toLowerCase()).default([]),
})
const imageTypes = ['image/png', 'image/jpeg', 'image/webp']
const captureTypes = new Set(['core-fields/signature', 'core-fields/drawing'])

export function uploadPolicy(respondent: StoredRespondent, path: readonly (string | number)[]) {
  const node = publishedFieldAtPath(respondent.form.schema, path)
  const root = path[0]
  const capture = node !== undefined && captureTypes.has(node.type)
  if (!node || (!capture && node.type !== 'core-fields/file' && node.type !== 'core-fields/image') || node.logic?.value !== undefined
    || (typeof root === 'string' && respondent.session.lockedKeys.includes(root))) {
    throw new WfError('validation.upload_field', 'The published field does not accept uploads')
  }
  const sensitive = node.sensitive === true
  if (capture) return { maxSizeMb: 32, maxFiles: 1, accept: ['image/png'], imageOnly: true, capture, sensitive }
  const props = uploadFieldProps.safeParse(node.props)
  if (!props.success) throw new WfError('validation.upload_field', 'The published file configuration is unavailable')
  const imageOnly = node.type === 'core-fields/image'
  return { ...props.data, accept: imageOnly ? imageTypes : props.data.accept, imageOnly, capture, sensitive }
}

export function checkUploadType(accept: readonly string[], filename: string, mime: string, allowUnknown = false): void {
  if (accept.length === 0) return
  const lower = filename.toLowerCase()
  const supported = accept.some(value => {
    if (value.startsWith('.')) return lower.endsWith(value)
    if (allowUnknown && (mime === '' || mime === 'application/octet-stream')) return true
    return value.endsWith('/*') ? mime.startsWith(value.slice(0, -1)) : value === mime
  })
  if (!supported) throw new WfError('validation.upload_type', 'The field does not accept this file type')
}

function tooLarge(): never {
  throw new TusProtocolError(413, 'upload.size', 'The file exceeds the remaining upload limit')
}

function constraints(record: UploadRecord, now: Date): UploadRecord {
  if (record.status === 'deleted' || record.expiresAt <= now) {
    throw new WfError('upload.expired', 'The upload is no longer available')
  }
  return record
}

export function uploadStagingKey({ storageKey, id }: Pick<UploadRecord, 'storageKey' | 'id'>): string {
  return storageKey.slice(0, storageKey.lastIndexOf('/') + 1) + id
}

export async function readUploadRecord(tx: SqlExecutor, respondent: StoredRespondent, id: string, now: Date, lock = false): Promise<UploadRecord> {
  const [record] = await tx.query(`
    SELECT u.id, f.id AS "fileId", f.adapter, f.storage_key AS "storageKey", f.name, f.mime,
      f.size::float8 AS size, u.length::float8 AS length, u.offset_bytes::float8 AS offset, u.expires_at AS "expiresAt", f.status, u.metadata,
      COALESCE(f.scan->>'state' = 'pending', false) AS "scanPending"
    FROM core.uploads u
    JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
    WHERE u.tenant_id = $1 AND u.id = $2 AND u.owner_session_id = $3
      AND f.owner_type = 'respondent_session' AND f.owner_id = $3 AND f.respondent_session_id = $3
    ${lock ? 'FOR UPDATE OF u' : ''}
  `, [respondent.link.tenantId, id, respondent.session.id])
  if (!record) throw new WfError('upload.not_found', 'The upload was not found')
  return constraints(uploadRecordSchema.parse(record), now)
}

export async function reserveUpload(tx: SqlExecutor, authority: SqlExecutor, respondent: StoredRespondent, adapter: string, input: Creation, now: Date,
  requireProtection?: () => Promise<void>): Promise<UploadRecord> {
  const policy = uploadPolicy(respondent, input.path)
  if (input.length > policy.maxSizeMb * 1024 ** 2) return tooLarge()
  checkUploadType(policy.accept, input.name, input.mime, true)
  if (policy.sensitive) await requireProtection?.()
  const tenantId = respondent.link.tenantId
  const { id: owner, expiresAt } = respondent.session
  const path = JSON.stringify(input.path)
  const replaced = input.replaceFileId ?? null
  if (replaced !== null) {
    if (!policy.capture) throw new WfError('validation.upload_replacement', 'The published field does not replace captured files')
    const [existing] = await tx.query(`
      SELECT f.id FROM core.files f
      JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id AND u.owner_session_id = f.owner_id
      WHERE f.tenant_id = $1 AND f.owner_id = $2 AND f.respondent_session_id = $2 AND f.id = $3
        AND f.owner_type = 'respondent_session' AND f.status IN ('clean','quarantined') AND u.metadata->'path' = $4::text::jsonb
    `, [tenantId, owner, replaced, path])
    if (!existing) throw new WfError('upload.not_found', 'The existing capture was not found')
  }
  const [reserved] = await tx.query(`
    SELECT COALESCE(SUM(u.length), 0)::text AS bytes,
      COUNT(*) FILTER (WHERE u.metadata->'path' = $4::text::jsonb AND f.id IS DISTINCT FROM $5::text)::text AS files
    FROM core.uploads u
    JOIN core.files f ON f.tenant_id = u.tenant_id AND f.id = u.file_id
    WHERE u.tenant_id = $1 AND u.owner_session_id = $2 AND f.owner_type = 'respondent_session' AND f.owner_id = $2
      AND f.status IN ('uploading','quarantined','clean') AND (f.status <> 'uploading' OR u.expires_at > $3)
  `, [tenantId, owner, now, path, replaced])
  if (decimal.parse(reserved?.bytes) + input.length > maxUploadSize || decimal.parse(reserved?.files) >= policy.maxFiles) return tooLarge()
  await requireStorageCapacity(tx, authority, tenantId, input.length)
  const id = newId('upl')
  const fileId = newId('fil')
  const month = now.toISOString().slice(0, 7).replace('-', '/')
  const storageKey = `t/${tenantId}/${month}/${fileId}`
  const mime = input.mime || 'application/octet-stream'
  const metadata = { fieldKey: input.fieldKey, path: input.path, ...(replaced !== null && { replaceFileId: replaced }) }
  await tx.query(`
    INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, status, owner_type, owner_id, respondent_session_id, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'uploading','respondent_session',$8,$8,$9)
  `, [fileId, tenantId, adapter, storageKey, input.name, mime, input.length, owner, expiresAt])
  await tx.query(`
    INSERT INTO core.uploads (id, tenant_id, file_id, length, owner_session_id, metadata, expires_at)
    VALUES ($1,$2,$3,$4,$5,$6::text::jsonb,$7)
  `, [id, tenantId, fileId, input.length, owner, JSON.stringify(metadata), expiresAt])
  return { id, fileId, adapter, storageKey, name: input.name, mime, size: input.length, length: input.length, offset: 0, expiresAt, status: 'uploading', scanPending: false, metadata }
}

export async function appendUpload(tx: SqlExecutor, respondent: StoredRespondent, storage: UploadStorage, record: UploadRecord,
  offset: number, bytes: Uint8Array, requireProtection?: () => Promise<void>): Promise<UploadRecord> {
  if (offset !== record.offset) throw new WfError('conflict.upload_offset', 'The upload offset has changed')
  if (bytes.length > record.length - offset) return tooLarge()
  if (bytes.length === 0) return record
  if (record.status !== 'uploading') throw new WfError('conflict.upload_complete', 'The upload is already complete')
  if (record.adapter !== storage.name) throw new WfError('plugin.unavailable', 'The upload storage is unavailable')
  if (requireProtection && uploadPolicy(respondent, uploadFieldPathSchema.parse(record.metadata.path)).sensitive) await requireProtection()
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } })
  await storage.driver.append(uploadStagingKey(record), body, offset)
  const [changed] = await tx.query(`
    UPDATE core.uploads SET offset_bytes = $5
    WHERE tenant_id = $1 AND owner_session_id = $2 AND id = $3 AND offset_bytes = $4 RETURNING id
  `, [respondent.link.tenantId, respondent.session.id, record.id, offset, offset + bytes.length])
  if (!changed) throw new WfError('conflict.upload_offset', 'The upload offset has changed')
  return { ...record, offset: offset + bytes.length }
}

export async function terminateUpload(tx: SqlExecutor, respondent: StoredRespondent, record: UploadRecord): Promise<void> {
  await tx.query(`
    UPDATE core.files SET status = 'deleted'
    WHERE tenant_id = $1 AND id = $2 AND owner_type = 'respondent_session' AND owner_id = $3
  `, [respondent.link.tenantId, record.fileId, respondent.session.id])
}

export async function removeRespondentAttachment(tx: SqlExecutor, respondent: StoredRespondent, fileId: string): Promise<void> {
  const [removed] = await tx.query(`
    UPDATE core.files f SET status = 'deleted'
    FROM core.uploads u
    WHERE f.tenant_id = $1 AND f.id = $2 AND f.owner_type = 'respondent_session'
      AND f.owner_id = $3 AND f.respondent_session_id = $3 AND f.status IN ('clean','quarantined','deleted')
      AND u.tenant_id = f.tenant_id AND u.owner_session_id = $3 AND u.file_id = f.id
    RETURNING f.id
  `, [respondent.link.tenantId, fileId, respondent.session.id])
  if (!removed) throw new WfError('upload.not_found', 'The attachment was not found')
}
