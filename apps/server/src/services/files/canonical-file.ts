import { createHash } from 'node:crypto'
import type { StorageDriver } from '@wrongform/kernel'

export async function storeCanonicalFile(driver: StorageDriver, file: { readonly storageKey: string; readonly size: number; readonly mime: string },
  body: ReadableStream<Uint8Array>): Promise<string> {
  const digest = createHash('sha256')
  const hashed = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      digest.update(chunk)
      controller.enqueue(chunk)
    },
  }))
  try { await driver.put(file.storageKey, hashed, { size: file.size, mime: file.mime }) } catch (error) {
    void hashed.cancel(error).catch(() => {})
    throw error
  }
  return digest.digest('hex')
}
