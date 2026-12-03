import { resolveText } from '@wrongform/plugin-sdk'
import type { ExportColumn, ExportRow } from '@wrongform/plugin-sdk'

export function prepareColumns(columns: readonly ExportColumn[], locale = 'en') {
  const keys = new Set<string>()
  const language = locale.split('-')[0] ?? locale
  return columns.map(({ key, label }) => {
    if (keys.has(key)) throw new TypeError(`Repeated export column ${key}`)
    keys.add(key)
    return { key, label: resolveText(label, locale, language) || resolveText(label, 'en', 'en') || key }
  })
}

export function cellValue(row: ExportRow, key: string) {
  return Object.hasOwn(row, key) ? row[key] ?? null : null
}

export const textBufferThreshold = 32 * 1024

export async function* encodeText(chunks: AsyncIterable<string>): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder()
  let buffer = ''
  for await (const chunk of chunks) {
    buffer += chunk
    if (buffer.length >= textBufferThreshold) {
      yield encoder.encode(buffer)
      buffer = ''
    }
  }
  if (buffer.length > 0) yield encoder.encode(buffer)
}

export async function writeBytes(out: WritableStream<Uint8Array>, chunks: AsyncIterable<Uint8Array>): Promise<void> {
  const writer = out.getWriter()
  try {
    for await (const chunk of chunks) await writer.write(chunk)
    await writer.close()
  } catch (error) {
    await writer.abort(error).catch(() => {})
    throw error
  } finally {
    writer.releaseLock()
  }
}
