import { v } from '@oxog/vld'
import type { InstallationKeySource } from '@wrongform/kernel'
import { resolveInstallationPublicUrl, type SqlExecutor } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter } from '../../http/route.js'
import { fileDisposition, isOpaqueAttachment, unavailableFile } from './private-file-response.js'
import { createSignedFileUrls, fileUrlSeconds, type FileUrlGrant } from './signed-url.js'
import { uploadStorageFor, type UploadStorageSelection } from './upload-records.js'

export const fileLinkResponses = { 200: { description: 'Short-lived file link', schema: v.strictObject({ url: v.string(), expiresAt: v.string() }) } }
export const fileLinkSchema = v.strictObject({ adapter: v.string(), storageKey: v.string(), name: v.string(), mime: v.string() })
export const privateFileHeaders = { 'Cache-Control': 'private, no-store' }

// Download handlers use the usual private-file response for repeated signatures or expiry values.
export function signedFileParameters(required: boolean): readonly HttpParameter[] {
  return ['exp', 'sig'].map(name => ({ in: 'query', name, required, schema: v.string(), repetition: 'handler' }))
}

export function createPrivateFileLinks(storage: UploadStorageSelection, masterKey: InstallationKeySource, publicUrl: string) {
  const signer = createSignedFileUrls(masterKey, publicUrl)
  const fallback = new URL(publicUrl)
  return {
    verify: signer.verify,
    async issue(tx: SqlExecutor, row: unknown, { forcePrivateStream, ...scope }: Omit<FileUrlGrant, 'disposition'> & {
      readonly forcePrivateStream?: boolean
    }, requested: string | null, now: Date, customOrigin?: string) {
      if (!row) return unavailableFile()
      const file = fileLinkSchema.parse(row)
      const driver = uploadStorageFor(storage, file.adapter)?.driver
      if (!driver) return unavailableFile()
      const opaque = isOpaqueAttachment(file)
      const disposition = opaque ? 'attachment' : fileDisposition(file.mime, requested)
      const grant = { ...scope, disposition }
      const signed = driver.presignGet && !customOrigin && !forcePrivateStream && !opaque
        ? { url: await driver.presignGet(file.storageKey, { expiresInSeconds: fileUrlSeconds, filename: file.name, disposition }),
          expiresAt: new Date(now.getTime() + fileUrlSeconds * 1_000).toISOString() }
        : signer.issue(grant, now, customOrigin ? new URL(customOrigin) : await resolveInstallationPublicUrl(tx, fallback))
      return jsonResponse(signed, 200, privateFileHeaders)
    },
  }
}
