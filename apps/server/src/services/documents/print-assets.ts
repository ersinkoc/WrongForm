import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import type { PrintSelection } from '@wrongform/renderer/print'
import { verifyAttachment } from '../exports/attachments.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { isSubmissionFileField } from '../submissions/submission-files.js'
import { printImageExtensions, printImageMimes, printImagePixels } from './print-image-size.js'

const maxImageBytes = 4 * 1024 ** 2
const maxAssetBytes = 12 * 1024 ** 2
const maxHeaderLogoBytes = 160 * 1024
const maxImagePixels = 8_000_000
const maxAssetPixels = 16_000_000
const maxImages = 32
const imageMime = v.enum(printImageMimes)
const imageRecord = v.strictObject({ fileId: respondentFileIdSchema, name: v.string(), mime: imageMime, size: v.number().int().min(1).max(maxImageBytes),
  adapter: v.string(), storageKey: v.string(), sha256: v.string().regex(/^[0-9a-f]{64}$/u) })
type ImageRecord = v.infer<typeof imageRecord>

export async function readDocumentImages(tx: SqlExecutor, tenantId: string, submissionId: string, selection: PrintSelection) {
  const refs = new Map(selection.attachments.flatMap(({ type, ref }) =>
    isSubmissionFileField(type) && imageMime.safeParse(ref.mime).success && ref.size > 0 && ref.size <= maxImageBytes
      && respondentFileIdSchema.safeParse(ref.fileId).success ? [[ref.fileId, ref] as const] : []))
  if (!refs.size) return []
  const rows = await tx.query(`SELECT id AS "fileId", name, mime, size::float8 AS size, adapter, storage_key AS "storageKey", sha256
    FROM core.files WHERE tenant_id = $1 AND owner_type = 'submission' AND owner_id = $2 AND id = ANY($3::text[])
      AND status = 'clean' AND sha256 IS NOT NULL AND size BETWEEN 1 AND $4 AND mime = ANY($5::text[])
      AND (expires_at IS NULL OR expires_at > transaction_timestamp())`, [tenantId, submissionId, [...refs.keys()], maxImageBytes, printImageMimes])
  const found = new Map(rows.map(row => {
    const file = imageRecord.parse(row)
    return [file.fileId, file]
  }))
  return [...refs].flatMap(([id, ref]) => {
    const image = found.get(id)
    return image?.name === ref.name && image.mime === ref.mime && image.size === ref.size ? [image] : []
  })
}

function validImageIds(fileIds: readonly string[]) {
  return [...new Set(fileIds.filter(id => respondentFileIdSchema.safeParse(id).success))]
}

function orderedImages(ids: readonly string[], rows: readonly unknown[]) {
  const found = new Map(rows.map(row => {
    const image = imageRecord.parse(row)
    return [image.fileId, image]
  }))
  return ids.flatMap(id => {
    const image = found.get(id)
    return image ? [image] : []
  })
}

export async function readDraftDocumentImages(tx: SqlExecutor, tenantId: string, workspaceId: string, fileIds: readonly string[]) {
  const ids = validImageIds(fileIds)
  if (!ids.length) return []
  const rows = await tx.query(`SELECT id AS "fileId", name, mime, size::float8 AS size, adapter, storage_key AS "storageKey", sha256
    FROM core.files WHERE tenant_id = $1 AND media_workspace_id = $2 AND id = ANY($3::text[])
      AND owner_type = 'form_media' AND status = 'clean' AND sha256 IS NOT NULL AND size BETWEEN 1 AND $4
      AND mime = ANY($5::text[]) AND (expires_at IS NULL OR expires_at > transaction_timestamp())`,
  [tenantId, workspaceId, ids, maxImageBytes, printImageMimes])
  return orderedImages(ids, rows)
}

export async function readPublishedDocumentImages(tx: SqlExecutor, tenantId: string,
  { formId, versionId, workspaceId }: { readonly formId: string; readonly versionId: string; readonly workspaceId: string }, fileIds: readonly string[]) {
  const ids = validImageIds(fileIds)
  if (!ids.length) return []
  const rows = await tx.query(`SELECT f.id AS "fileId", f.name, f.mime, f.size::float8 AS size, f.adapter, f.storage_key AS "storageKey", f.sha256
    FROM core.form_version_media m JOIN core.files f ON f.tenant_id = m.tenant_id AND f.id = m.file_id
    WHERE m.tenant_id = $1 AND m.form_id = $2 AND m.version_id = $3 AND f.media_workspace_id = $4 AND m.file_id = ANY($5::text[])
      AND f.owner_type = 'form_media' AND f.status = 'clean' AND f.sha256 IS NOT NULL AND f.size BETWEEN 1 AND $6
      AND f.mime = ANY($7::text[]) AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())`,
  [tenantId, formId, versionId, workspaceId, ids, maxImageBytes, printImageMimes])
  return orderedImages(ids, rows)
}

export async function readDocumentLogo(tx: SqlExecutor, tenantId: string, formId: string) {
  const [logo] = await tx.query(`
    SELECT f.id AS "fileId", f.name, f.mime, f.size::float8 AS size, f.adapter, f.storage_key AS "storageKey", f.sha256
    FROM core.forms form JOIN core.themes t ON t.tenant_id = form.tenant_id AND t.id = form.theme_id
    JOIN core.files f ON f.tenant_id = t.tenant_id AND f.id = t.logo_file_id AND f.owner_type = 'theme' AND f.owner_id = t.id
    WHERE form.tenant_id = $1 AND form.id = $2 AND form.deleted_at IS NULL
      AND f.status = 'clean' AND f.sha256 IS NOT NULL AND f.size BETWEEN 1 AND $3 AND f.mime = ANY($4::text[])
      AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())
  `, [tenantId, formId, maxImageBytes, printImageMimes])
  return logo ? imageRecord.parse(logo) : undefined
}

export async function loadDocumentHeaderLogo(logo: ImageRecord | undefined, storage: UploadStorageSelection, signal: AbortSignal) {
  if (!logo || logo.size > maxHeaderLogoBytes) return
  const { paths, assets } = await loadDocumentAssets([logo], storage, signal)
  const path = paths.get(logo.fileId)
  const image = path && assets[path]
  if (image) return `data:${logo.mime};base64,${Buffer.from(image).toString('base64')}`
}

export async function loadDocumentAssets(images: readonly ImageRecord[], storage: UploadStorageSelection, signal: AbortSignal) {
  const paths = new Map<string, string>()
  const assets: Record<string, Uint8Array> = {}
  let remainingBytes = maxAssetBytes
  let remainingPixels = maxAssetPixels
  let remainingReads = maxImages
  for (const image of images) {
    signal.throwIfAborted()
    if (remainingReads === 0 || remainingPixels === 0) break
    if (image.size > remainingBytes) continue
    const driver = uploadStorageFor(storage, image.adapter)?.driver
    if (!driver) continue
    remainingReads -= 1
    remainingBytes -= image.size
    if ((await driver.head(image.storageKey))?.size !== image.size) continue
    signal.throwIfAborted()
    const checked = verifyAttachment(await driver.get(image.storageKey), image, signal)
    const bytes = new Uint8Array(await new Response(checked).arrayBuffer())
    const pixels = printImagePixels(image.mime, bytes)
    if (pixels === 0 || pixels > maxImagePixels || pixels > remainingPixels) continue
    const path = `attachments/${image.fileId}.${printImageExtensions[image.mime]}`
    paths.set(image.fileId, path)
    assets[path] = bytes
    remainingPixels -= pixels
  }
  return { paths, assets }
}
