import { newId, WfError } from '@wrongform/kernel'
import type { EventOrigin, OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { requireStorageCapacity } from '../tenancy/tenant-usage.js'
import { storeCanonicalFile } from './canonical-file.js'
import type { UploadStorage } from './upload-records.js'

export async function storeOwnedUpload(tx: OutboxTransaction, authority: SqlExecutor,
  scope: EventOrigin & { readonly tenantId: string; readonly enabledPlugins?: ReadonlySet<string> },
  kernel: Pick<WrongformKernel, 'hooks'>, storage: UploadStorage, owner: { readonly type: 'form_media' | 'theme' | 'template' | 'ai'; readonly id: string },
  input: { readonly name: string; readonly mime: string; readonly size: number; stream(): ReadableStream<Uint8Array> },
  scanFiles: boolean, rejectionMessage: string,
  link?: (file: { readonly fileId: string }) => Promise<void>) {
  const { tenantId, now } = scope
  const { name, mime, size } = input
  const fileId = newId('fil')
  const file = { fileId, name, mime, size }
  const review = await kernel.hooks.run('file.beforeAccept', {
    file: { id: fileId, name, mime, size }, owner, sniffedMime: mime,
  }, scope, scope.enabledPlugins)
  if (review.action === 'reject') throw new WfError('validation.upload_rejected', rejectionMessage)
  await requireStorageCapacity(tx, authority, tenantId, size)
  const scan = scanFiles && review.action !== 'quarantine' ? { state: 'pending' } : null
  const status = review.action === 'quarantine' || scan ? 'quarantined' : 'clean'
  const month = now.toISOString().slice(0, 7).replace('-', '/')
  const storageKey = `t/${tenantId}/${month}/${fileId}`
  const sha256 = await storeCanonicalFile(storage.driver, { storageKey, size, mime }, input.stream())
  try {
    await tx.query(`
      INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id, media_workspace_id, scan)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
    `, [fileId, tenantId, storage.name, storageKey, name, mime, size, sha256, status, owner.type, owner.id,
      owner.type === 'form_media' ? owner.id : null, scan])
    const data = { ownerType: owner.type, ownerId: owner.id, mime, size }
    const eventScope = { subject: { type: 'file', id: fileId } }
    await tx.emit('file.uploaded', data, eventScope)
    if (scan) await tx.emit('file.scan_requested', data, eventScope)
    if (status === 'clean') await tx.emit('file.accepted', data, eventScope)
    await link?.(file)
  } catch (error) {
    await storage.driver.delete(storageKey).catch(() => {})
    throw error
  }
  return { file, status }
}
