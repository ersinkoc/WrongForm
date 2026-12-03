import type { ExportDeflate, ExportFormatDef } from '@wrongform/plugin-sdk'
import { workbookParts } from './xlsx-writer/workbook.js'
import { writeZip } from './zip-writer.js'

export function createXlsxFormat(deflateRaw: ExportDeflate): ExportFormatDef {
  return {
    name: 'xlsx',
    label: { en: 'Excel workbook', tr: 'Excel çalışma kitabı' },
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
    write(input, out) { return writeZip(workbookParts(input), out, deflateRaw) },
  }
}
