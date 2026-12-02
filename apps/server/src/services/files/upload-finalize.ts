import { createHash } from 'node:crypto'
import { WfError, type SqlExecutor, type WrongformKernel } from '@wrongform/kernel'
import type { StoredRespondent } from '../respondent/session-access.js'
import { stripImageMetadata } from './exif-strip.js'
import { identifyUpload, UploadMediaMismatch, type StoredFileSource } from './sniff.js'
import { checkUploadType, removeRespondentAttachment, uploadPolicy, uploadStagingKey, type UploadRecord, type UploadStorage } from './upload-records.js'
import { respondentFileIdSchema, uploadFieldPathSchema } from './tus-protocol.js'

export interface UploadCompletion {
  readonly record: UploadRecord
  readonly issue?: 'validation.upload_type' | 'validation.upload_rejected'
}

type UploadFinalizer = (tx: SqlExecutor, respondent: StoredRespondent, storage: UploadStorage,
  record: UploadRecord) => Promise<UploadCompletion>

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

async function storeCanonical(storage: UploadStorage, record: UploadRecord, body: ReadableStream<Uint8Array>): Promise<string> {
  const digest = createHash('sha256')
  const hashed = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      digest.update(chunk)
      controller.enqueue(chunk)
    },
  }))
  try { await storage.driver.put(record.storageKey, hashed, { size: record.size, mime: record.mime }) } catch (error) {
    void hashed.cancel(error).catch(() => {})
    throw error
  }
  return digest.digest('hex')
}

export function createUploadFinalizer(kernel: Pick<WrongformKernel, 'events' | 'hooks' | 'requests'>): UploadFinalizer {
  const { outbox } = kernel.events
  if (!outbox) throw new WfError('server.infrastructure_unavailable', 'Upload completion requires the event outbox')
  return async (tx, respondent, storage, record) => {
    if (record.offset !== record.length || record.status !== 'uploading') return { record }
    if (record.adapter !== storage.name) throw new WfError('plugin.unavailable', 'The upload storage is unavailable')
    const tenantId = respondent.link.tenantId
    const ownerId = respondent.session.id
    const ownerType = 'respondent_session'
    const actor = { kind: 'respondent', id: ownerId } as const
    const context = { ...kernel.requests.require(), tenantId, actor, locale: respondent.session.locale }
    const events = outbox.bind(tx, { ...context, actor })
    let completed: UploadRecord
    let issue: UploadCompletion['issue']
    let sha256: string | null = null
    try {
      const source = uploadSource(storage, record)
      const path = uploadFieldPathSchema.parse(record.metadata.path)
      const policy = uploadPolicy(respondent, path)
      const mime = await identifyUpload(source, { name: record.name, declaredMime: record.mime, imageOnly: policy.imageOnly })
      checkUploadType(policy.accept, record.name, mime)
      const sanitized = await stripImageMetadata(source, mime)
      const size = sanitized?.size ?? source.size
      const review = await kernel.requests.run(context, () => kernel.hooks.run('file.beforeAccept', {
        file: { id: record.fileId, name: record.name, mime, size }, owner: { type: ownerType, id: ownerId }, sniffedMime: mime,
      }, { tenantId, requestId: context.requestId }))
      if (review.action === 'reject') {
        issue = 'validation.upload_rejected'
        completed = { ...record, mime, size, status: 'rejected' }
      } else {
        completed = { ...record, mime, size, status: review.action === 'quarantine' ? 'quarantined' : 'clean' }
        const body = sanitized?.stream() ?? (size === 0 ? emptyBody() : await storage.driver.get(uploadStagingKey(record)))
        sha256 = await storeCanonical(storage, completed, body)
      }
    } catch (error) {
      if (!(error instanceof UploadMediaMismatch) && !(error instanceof WfError && error.code === 'validation.upload_type')) throw error
      issue = 'validation.upload_type'
      completed = { ...record, status: 'rejected' }
    }
    const [saved] = await tx.query(`
      UPDATE core.files SET mime = $4, size = $5, sha256 = $6, status = $7
      WHERE tenant_id = $1 AND id = $2 AND owner_type = 'respondent_session' AND owner_id = $3 AND status = 'uploading' RETURNING id
    `, [tenantId, record.fileId, ownerId, completed.mime, completed.size, sha256, completed.status])
    if (!saved) throw new WfError('conflict.upload_complete', 'The upload state has changed')
    if (completed.status === 'clean' || completed.status === 'quarantined') {
      const previous = record.metadata.replaceFileId
      if (previous !== undefined) await removeRespondentAttachment(tx, respondent, respondentFileIdSchema.parse(previous))
    }
    const eventData = { ownerType, ownerId, mime: completed.mime, size: completed.size }
    const eventScope = { subject: { type: 'file', id: record.fileId } }
    await events.emit('file.uploaded', eventData, eventScope)
    if (completed.status === 'clean') await events.emit('file.accepted', eventData, eventScope)
    if (completed.status === 'rejected') await events.emit('file.rejected', eventData, eventScope)
    return { record: completed, ...(issue !== undefined && { issue }) }
  }
}
