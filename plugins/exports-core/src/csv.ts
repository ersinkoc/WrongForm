import { v } from '@oxog/vld'
import type { EventData, ExportFormatDef, ExportWriteInput } from '@wrongform/plugin-sdk'
import { cellValue, encodeText, prepareColumns, writeBytes } from './table.js'

const optionsSchema = v.strictObject({ bom: v.boolean().optional() }).optional()
const formulaPrefix = /^[=+\-@]/u

function csvCell(value: EventData): string {
  if (value === null) return ''
  let text = typeof value === 'string' ? value : JSON.stringify(value)
  if (typeof value === 'string' && formulaPrefix.test(text.trimStart())) text = `'${text}`
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

async function* lines(input: ExportWriteInput, columns: ReturnType<typeof prepareColumns>, bom: boolean): AsyncGenerator<string> {
  yield `${bom ? '\uFEFF' : ''}${columns.map(({ label }) => csvCell(label)).join(',')}\r\n`
  for await (const row of input.rows) {
    yield columns.map(({ key }) => csvCell(cellValue(row, key))).join(',') + '\r\n'
  }
}

export function csvChunks(input: ExportWriteInput): AsyncIterable<Uint8Array> {
  const options = optionsSchema.parse(input.options)
  const columns = prepareColumns(input.columns, input.locale)
  return encodeText(lines(input, columns, options?.bom ?? false))
}

export const csv: ExportFormatDef = {
  name: 'csv',
  label: { en: 'CSV', tr: 'CSV' },
  mime: 'text/csv; charset=utf-8',
  extension: 'csv',
  async write(input, out) {
    await writeBytes(out, csvChunks(input))
  },
}
