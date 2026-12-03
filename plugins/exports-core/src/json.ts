import type { ExportFormatDef, ExportWriteInput } from '@wrongform/plugin-sdk'
import { cellValue, encodeText, prepareColumns, writeBytes } from './table.js'

async function* chunks(input: ExportWriteInput, columns: ReturnType<typeof prepareColumns>): AsyncGenerator<string> {
  yield `{"columns":${JSON.stringify(columns)},"rows":[`
  let separator = ''
  for await (const row of input.rows) {
    const values = Object.fromEntries(columns.map(({ key }) => [key, cellValue(row, key)]))
    yield separator + JSON.stringify(values)
    separator = ','
  }
  yield ']}\n'
}

export function jsonChunks(input: ExportWriteInput): AsyncIterable<Uint8Array> {
  return encodeText(chunks(input, prepareColumns(input.columns, input.locale)))
}

export const json: ExportFormatDef = {
  name: 'json',
  label: { en: 'JSON', tr: 'JSON' },
  mime: 'application/json',
  extension: 'json',
  async write(input, out) {
    await writeBytes(out, jsonChunks(input))
  },
}
