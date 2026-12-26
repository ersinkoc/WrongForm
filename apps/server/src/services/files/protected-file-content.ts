import { v } from '@oxog/vld'
import type { SqlExecutor, StorageDriver, TenantResponseKeyStore } from '@wrongform/kernel'
import { storeCanonicalFile } from './canonical-file.js'
import { decryptFileStream, encryptedFileSize, encryptFileStream } from './encrypted-stream.js'

export const fileContentKeyVersion = v.number().int().positive().nullable()

interface FileDescriptor {
  readonly storageKey: string
  readonly size: number
}

export function storedFileSize(file: FileDescriptor & { readonly contentKeyVersion: number | null }): number {
  return file.contentKeyVersion === null ? file.size : encryptedFileSize(file.size)
}

export function createProtectedFileContent(keys: Pick<TenantResponseKeyStore, 'current' | 'forVersion'>) {
  return {
    async requireKey(authority: SqlExecutor, tenantId: string): Promise<void> {
      const { key } = await keys.current(authority, tenantId, { create: false })
      key.fill(0)
    },
    async save(tx: SqlExecutor, driver: StorageDriver, tenantId: string,
      file: FileDescriptor & { readonly fileId: string; readonly mime: string }, body: ReadableStream<Uint8Array>,
      routed?: { readonly authority: SqlExecutor; readonly reference: (version: number) => Promise<void> }) {
      const { key, version } = await keys.current(routed?.authority ?? tx, tenantId, routed && { create: false }).catch(error => {
        void body.cancel(error).catch(() => {})
        throw error
      })
      try {
        await routed?.reference(version).catch(error => {
          void body.cancel(error).catch(() => {})
          throw error
        })
        let size: number
        try { size = encryptedFileSize(file.size) } catch (error) {
          await body.cancel(error).catch(() => {})
          throw error
        }
        const sha256 = await storeCanonicalFile(driver, file, body, {
          size, mime: 'application/octet-stream',
          encode: plain => encryptFileStream(plain, key, { tenantId, fileId: file.fileId, size: file.size, keyVersion: version }),
        })
        return { sha256, contentKeyVersion: version }
      } finally { key.fill(0) }
    },
    async open(tx: SqlExecutor, driver: StorageDriver, tenantId: string,
      { storageKey, size, fileId, contentKeyVersion }: FileDescriptor & { readonly fileId: string; readonly contentKeyVersion: number | null }) {
      if (contentKeyVersion === null) return driver.get(storageKey)
      const { key } = await keys.forVersion(tx, tenantId, contentKeyVersion)
      try {
        const stream = await driver.get(storageKey)
        try {
          return decryptFileStream(stream, key, { tenantId, fileId, size, keyVersion: contentKeyVersion })
        } catch (error) {
          await stream.cancel(error).catch(() => {})
          throw error
        }
      } finally { key.fill(0) }
    },
  }
}

export type ProtectedFileContent = ReturnType<typeof createProtectedFileContent>
