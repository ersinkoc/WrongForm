import { isRestError } from '@azure/storage-blob'
import type { ContainerClient, NodeJSReadableStream } from '@azure/storage-blob'
import { readStorageParts } from '@wrongform/plugin-sdk'
import type { StorageDriver } from '@wrongform/plugin-sdk'

const partSize = 8 * 1024 ** 2

function blobSize(size: number | undefined): number {
  if (size === undefined || !Number.isSafeInteger(size) || size < 0) throw new Error('Azure returned an invalid blob size')
  return size
}

function webStream(body: NodeJSReadableStream): ReadableStream<Uint8Array> {
  const chunks = body[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next()
      if (next.done) {
        controller.close()
        return
      }
      const chunk: unknown = next.value
      if (!(chunk instanceof Uint8Array)) {
        body.destroy()
        throw new Error('Azure returned an invalid blob stream')
      }
      controller.enqueue(chunk)
    },
    cancel() {
      body.destroy()
    },
  })
}

export function createAzureDriver(container: ContainerClient): StorageDriver & Required<Pick<StorageDriver, 'list'>> {
  return {
    async put(key, body, meta) {
      if (!Number.isSafeInteger(meta.size) || meta.size < 0 || meta.size > partSize * 50_000) {
        throw new RangeError('Invalid Azure blob size')
      }
      const blob = container.getBlockBlobClient(key)
      const parts = readStorageParts(body, meta.size, partSize)
      const headers = { blobHTTPHeaders: { blobContentType: meta.mime } }
      if (meta.size <= partSize) {
        for await (const bytes of parts) await blob.upload(bytes, bytes.byteLength, headers)
        return
      }
      const transfer = crypto.randomUUID()
      const blocks: string[] = []
      for await (const bytes of parts) {
        const id = btoa(`${transfer}:${String(blocks.length).padStart(5, '0')}`)
        await blob.stageBlock(id, bytes, bytes.byteLength)
        blocks.push(id)
      }
      await blob.commitBlockList(blocks, headers)
    },

    async get(key, range) {
      const size = range ? range.end - range.start + 1 : undefined
      const result = await container.getBlockBlobClient(key).download(range?.start, size)
      const body = result.readableStreamBody
      if (!body) throw new Error('Azure did not return a blob stream')
      if (range && (
        result._response.status !== 206 || result.contentLength !== size
        || !result.contentRange?.startsWith(`bytes ${range.start}-${range.end}/`)
      )) {
        body.destroy()
        throw new Error('Azure did not return the requested byte range')
      }
      return webStream(body)
    },

    async head(key) {
      try {
        const result = await container.getBlockBlobClient(key).getProperties()
        return { size: blobSize(result.contentLength) }
      } catch (error) {
        if (isRestError(error) && error.statusCode === 404) return null
        throw error
      }
    },

    async *list(prefix) {
      for await (const blob of container.listBlobsFlat({ prefix })) {
        if (!blob.name.startsWith(prefix)) throw new Error('Azure returned a blob outside the requested prefix')
        yield { key: blob.name, size: blobSize(blob.properties.contentLength) }
      }
    },

    async delete(key) {
      await container.getBlockBlobClient(key).deleteIfExists()
    },
  }
}
