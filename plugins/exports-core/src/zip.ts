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

async function* entries(table: AsyncIterable<Uint8Array>, files: ExportWriteInput['files']): AsyncGenerator<ZipEntry> {
  yield { name: 'responses.csv', body: table }
  if (!files) return
  let index = 0
  for await (const file of files) {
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
      await writeZip(entries(csvChunks(input), input.files), out, deflateRaw)
    },
  }
}
