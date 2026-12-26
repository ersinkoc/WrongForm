import { createHash } from 'node:crypto'
import type { StorageDriver } from '@wrongform/kernel'

export async function storeCanonicalFile(driver: StorageDriver, file: { readonly storageKey: string; readonly size: number; readonly mime: string },
  body: ReadableStream<Uint8Array>, storage?: {
    readonly size: number; readonly mime: string
    readonly encode: (body: ReadableStream<Uint8Array>) => ReadableStream<Uint8Array>
  }): Promise<string> {
  const digest = createHash('sha256')
  const hashed = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      digest.update(chunk)
      controller.enqueue(chunk)
    },
  }))
  let content: ReadableStream<Uint8Array>
  try { content = storage?.encode(hashed) ?? hashed } catch (error) {
    await hashed.cancel(error).catch(() => {})
    throw error
  }
  const { size, mime } = storage ?? file
  try { await driver.put(file.storageKey, content, { size, mime }) } catch (error) {
    await content.cancel(error).catch(() => {})
    throw error
  }
  return digest.digest('hex')
}
