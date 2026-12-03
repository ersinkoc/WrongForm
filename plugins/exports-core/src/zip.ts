import type { ExportDeflate, ExportFormatDef, ExportWriteInput } from '@wrongform/plugin-sdk'
import { csvChunks } from './csv.js'
import { writeZip } from './zip-writer.js'
import type { ZipEntry } from './zip-writer.js'

function attachmentName(value: string): string {
  const name = Array.from(value.normalize('NFC')).slice(0, 120).map(character => {
    const code = character.codePointAt(0) ?? 0
    return code < 32 || code === 127 || '/\\:*?"<>|'.includes(character) ? '_' : character
  }).join('').trim().replace(/[. ]+$/u, '')
  return name || 'file'
}

async function* entries(input: ExportWriteInput, table: AsyncIterable<Uint8Array>): AsyncGenerator<ZipEntry> {
  yield { name: 'responses.csv', body: table }
  if (input.tables) {
    let index = 0
    for await (const table of input.tables) {
      index++
      const body = csvChunks({ ...table, ...(input.locale ? { locale: input.locale } : {}), options: input.options })
      yield { name: `tables/${index}-${attachmentName(table.name)}.csv`, body }
    }
  }
  if (!input.files) return
  let index = 0
  for await (const file of input.files) {
    index++
    yield { name: `attachments/${index}-${attachmentName(file.filename)}`, body: file.body }
  }
}

export function createZipFormat(deflateRaw: ExportDeflate): ExportFormatDef {
  return {
    name: 'zip',
    label: { en: 'ZIP archive', tr: 'ZIP arşivi' },
    mime: 'application/zip',
    extension: 'zip',
    async write(input, out) {
      await writeZip(entries(input, csvChunks(input)), out, deflateRaw)
    },
  }
}
