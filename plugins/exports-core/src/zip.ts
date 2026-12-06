import { v } from '@oxog/vld'
import type { ExportDeflate, ExportFormatDef, ExportWriteInput } from '@wrongform/plugin-sdk'
import { csvChunks } from './csv.js'
import { jsonChunks } from './json.js'
import { writeZip } from './zip-writer.js'
import type { ZipEntry } from './zip-writer.js'

function attachmentName(value: string): string {
  const name = Array.from(value.normalize('NFC')).slice(0, 120).map(character => {
    const code = character.codePointAt(0) ?? 0
    return code < 32 || code === 127 || '/\\:*?"<>|'.includes(character) ? '_' : character
  }).join('').trim().replace(/[. ]+$/u, '')
  return name || 'file'
}

const optionsSchema = v.strictObject({
  bom: v.boolean().optional(), tableFormat: v.enum(['csv', 'json']).exactOptional(), filesOnly: v.boolean().exactOptional(),
}).optional()

async function* entries(input: ExportWriteInput): AsyncGenerator<ZipEntry> {
  const { tableFormat = 'csv', filesOnly = false, ...csvOptions } = optionsSchema.parse(input.options) ?? {}
  if (!filesOnly) {
    const chunks = tableFormat === 'json' ? jsonChunks : csvChunks
    yield { name: `responses.${tableFormat}`, body: chunks({ ...input, options: csvOptions }) }
    if (input.tables) {
      let index = 0
      for await (const table of input.tables) {
        index++
        const body = chunks({ ...table, ...(input.locale ? { locale: input.locale } : {}), options: csvOptions })
        yield { name: `tables/${index}-${attachmentName(table.name)}.${tableFormat}`, body }
      }
    }
  }
  if (!input.files) return
  let index = 0
  for await (const file of input.files) {
    index++
    const name = `${index}-${attachmentName(file.filename)}`
    yield { name: filesOnly ? name : 'attachments/' + name, body: file.body }
  }
}

export function createZipFormat(deflateRaw: ExportDeflate): ExportFormatDef {
  return {
    name: 'zip',
    label: { en: 'ZIP archive', tr: 'ZIP arşivi' },
    mime: 'application/zip',
    extension: 'zip',
    async write(input, out) {
      await writeZip(entries(input), out, deflateRaw)
    },
  }
}
