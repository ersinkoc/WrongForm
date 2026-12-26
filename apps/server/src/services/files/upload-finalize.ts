import { WfError, type SqlExecutor, type WrongformKernel } from '@wrongform/kernel'
import type { StoredRespondent } from '../respondent/session-access.js'
import { lockStorageCapacity } from '../tenancy/tenant-usage.js'
import { storeCanonicalFile } from './canonical-file.js'
import { stripImageMetadata } from './exif-strip.js'
import type { ProtectedFileContent } from './protected-file-content.js'
import { identifyUpload, UploadMediaMismatch, type StoredFileSource } from './sniff.js'
import { checkUploadType, removeRespondentAttachment, uploadPolicy, uploadStagingKey, type UploadRecord, type UploadStorage } from './upload-records.js'
import { respondentFileIdSchema, uploadFieldPathSchema } from './tus-protocol.js'

export interface UploadCompletion {
  readonly record: UploadRecord
  readonly issue?: 'validation.upload_type' | 'validation.upload_rejected'
}

type UploadFinalizer = (tx: SqlExecutor, respondent: StoredRespondent, storage: UploadStorage,
  record: UploadRecord, routed?: Parameters<ProtectedFileContent['save']>[5]) => Promise<UploadCompletion>

async function collectRange(stream: ReadableStream<Uint8Array>, length: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const output = new Uint8Array(length)
  let offset = 0
  let completed = false
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) {
        completed = true
        if (offset !== length) throw new Error('Stored upload has an incomplete range')
        return output
      }
      if (offset + chunk.value.length > length) throw new Error('Stored upload exceeds the requested range')
      output.set(chunk.value, offset)
      offset += chunk.value.length
    }
  } finally {
    if (!completed) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

function uploadSource(storage: UploadStorage, record: UploadRecord): StoredFileSource {
  const key = uploadStagingKey(record)
  return {
    size: record.length,
    async read(start, length) { return collectRange(await storage.driver.get(key, { start, end: start + length - 1 }), length) },
  }
}

function emptyBody(): ReadableStream<Uint8Array> {
  return new ReadableStream({ start(controller) { controller.close() } })
}

export function createUploadFinalizer(kernel: Pick<WrongformKernel, 'events' | 'hooks' | 'requests'>, scanFiles: boolean, protection?: ProtectedFileContent): UploadFinalizer {
  const { outbox } = kernel.events
  if (!outbox) throw new WfError('server.infrastructure_unavailable', 'Upload completion requires the event outbox')
  return async (tx, respondent, storage, record, routed) => {
    if (record.offset !== record.length || record.status !== 'uploading') return { record }
    if (record.adapter !== storage.name) throw new WfError('plugin.unavailable', 'The upload storage is unavailable')
    const tenantId = respondent.link.tenantId
    await lockStorageCapacity(tx, tenantId)
    // Admission may reuse an expired reservation, so check again while holding the capacity lock.
    const [reservation] = await tx.query('SELECT $1::timestamptz > statement_timestamp() AS active', [record.expiresAt])
    if (reservation?.active !== true) throw new WfError('upload.expired', 'The upload is no longer available')
    const ownerId = respondent.session.id
    const ownerType = 'respondent_session'
    const actor = { kind: 'respondent', id: ownerId } as const
    const context = { ...kernel.requests.require(), tenantId, actor, locale: respondent.session.locale }
    const events = outbox.bind(tx, { ...context, actor })
    let completed: UploadRecord
    let issue: UploadCompletion['issue']
    let sha256: string | null = null
    let contentKeyVersion: number | null = null
    let scan: { readonly state: 'pending' } | null = null
    let stored = false
    try {
      const source = uploadSource(storage, record)
      const path = uploadFieldPathSchema.parse(record.metadata.path)
      const policy = uploadPolicy(respondent, path)
      const mime = await identifyUpload(source, { name: record.name, declaredMime: record.mime, imageOnly: policy.imageOnly })
      checkUploadType(policy.accept, record.name, mime)
      const sanitized = await stripImageMetadata(source, mime)
      const size = sanitized?.size ?? source.size
      if (size > record.length) throw new WfError('db.invalid_upload_size', 'The processed file exceeds its reservation')
      const review = await kernel.requests.run(context, () => kernel.hooks.run('file.beforeAccept', {
        file: { id: record.fileId, name: record.name, mime, size }, owner: { type: ownerType, id: ownerId }, sniffedMime: mime,
      }, { tenantId, requestId: context.requestId }))
      if (review.action === 'reject') {
        issue = 'validation.upload_rejected'
        completed = { ...record, mime, size, status: 'rejected' }
      } else {
        if (scanFiles && review.action !== 'quarantine') scan = { state: 'pending' }
        completed = {
          ...record, mime, size, scanPending: scan !== null,
          status: review.action === 'quarantine' || scan ? 'quarantined' : 'clean',
        }
        if (policy.sensitive && !protection) throw new WfError('encryption.key_unavailable', 'Private attachment encryption is unavailable')
        const body = sanitized?.stream() ?? (size === 0 ? emptyBody() : await storage.driver.get(uploadStagingKey(record)))
        if (policy.sensitive && protection) {
          ({ sha256, contentKeyVersion } = await protection.save(tx, storage.driver, tenantId, completed, body, routed))
        } else sha256 = await storeCanonicalFile(storage.driver, completed, body)
        stored = true
      }
    } catch (error) {
      if (!(error instanceof UploadMediaMismatch) && !(error instanceof WfError && error.code === 'validation.upload_type')) throw error
      issue = 'validation.upload_type'
      completed = { ...record, status: 'rejected' }
    }
    try {
      const [saved] = await tx.query(`
        UPDATE core.files SET mime = $4, size = $5, sha256 = $6, status = $7, scan = $8::jsonb, content_key_version = $9
        WHERE tenant_id = $1 AND id = $2 AND owner_type = 'respondent_session' AND owner_id = $3 AND status = 'uploading' RETURNING id
      `, [tenantId, record.fileId, ownerId, completed.mime, completed.size, sha256, completed.status, scan, contentKeyVersion])
      if (!saved) throw new WfError('conflict.upload_complete', 'The upload state has changed')
      if (!scan && (completed.status === 'clean' || completed.status === 'quarantined')) {
        const previous = record.metadata.replaceFileId
        if (previous !== undefined) await removeRespondentAttachment(tx, respondent, respondentFileIdSchema.parse(previous))
      }
      const eventData = { ownerType, ownerId, mime: completed.mime, size: completed.size }
      const eventScope = { subject: { type: 'file', id: record.fileId } }
      await events.emit('file.uploaded', eventData, eventScope)
      if (scan) await events.emit('file.scan_requested', eventData, eventScope)
      if (completed.status === 'clean') await events.emit('file.accepted', eventData, eventScope)
      if (completed.status === 'rejected') await events.emit('file.rejected', eventData, eventScope)
    } catch (error) {
      if (stored) await storage.driver.delete(completed.storageKey).catch(() => {})
      throw error
    }
    return { record: completed, ...(issue !== undefined && { issue }) }
  }
}
