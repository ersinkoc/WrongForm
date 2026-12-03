import { Readable } from 'node:stream'
import { createDeflateRaw } from 'node:zlib'
import type { ExportDeflate } from '@wrongform/plugin-sdk'

export const deflateExport: ExportDeflate = async function* (source) {
  const input = Readable.from(source, { objectMode: false, highWaterMark: 64 * 1024 })
  const compressed = input.compose(createDeflateRaw())
  for await (const chunk of compressed as AsyncIterable<unknown>) {
    if (!(chunk instanceof Uint8Array)) throw new TypeError('Expected compressed bytes')
    yield chunk
  }
}
