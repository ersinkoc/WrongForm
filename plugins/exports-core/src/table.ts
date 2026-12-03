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

const textBufferThreshold = 32 * 1024

export async function writeText(out: WritableStream<Uint8Array>, chunks: AsyncIterable<string>): Promise<void> {
  const encoder = new TextEncoder()
  const writer = out.getWriter()
  try {
    let buffer = ''
    for await (const chunk of chunks) {
      buffer += chunk
      if (buffer.length >= textBufferThreshold) {
        await writer.write(encoder.encode(buffer))
        buffer = ''
      }
    }
    if (buffer.length > 0) await writer.write(encoder.encode(buffer))
    await writer.close()
  } catch (error) {
    await writer.abort(error).catch(() => {})
    throw error
  } finally {
    writer.releaseLock()
  }
}
