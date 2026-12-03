import { v } from '@oxog/vld'
import type { EventData, ExportColumn, ExportTable } from '@wrongform/plugin-sdk'
import { cellValue, prepareColumns, textBufferThreshold } from '../table.js'
import { spreadsheetNamespace, xml } from './xml.js'

const dateValue = v.iso.date()
const dateTimeValue = v.iso.datetime({ offset: true })
const excelEpoch = Date.UTC(1899, 11, 31)
const excelLeapAdjustment = Date.UTC(1900, 2, 1)
const minExcelDate = Date.UTC(1900, 0, 1)
const maxExcelDate = Date.UTC(10000, 0, 1)
const dayMs = 86_400_000
const maxColumns = 16_384
const maxRows = 1_048_576
const maxCellLength = 32_767

export class SharedStrings {
  readonly #positions = new Map<string, number>()
  #textLength = 0

  index(value: string): number | undefined {
    const existing = this.#positions.get(value)
    if (existing !== undefined) return existing
    if (this.#positions.size >= 4096 || this.#textLength + value.length > 262_144) return undefined
    const index = this.#positions.size
    this.#positions.set(value, index)
    this.#textLength += value.length
    return index
  }

  async *xml(): AsyncGenerator<string> {
    yield `<sst xmlns="${spreadsheetNamespace}" uniqueCount="${this.#positions.size}">`
    for (const value of this.#positions.keys()) yield `<si><t xml:space="preserve">${xml(value)}</t></si>`
    yield '</sst>'
  }
}

function columnReference(index: number): string {
  let reference = ''
  while (index > 0) {
    index--
    reference = String.fromCharCode(65 + index % 26) + reference
    index = Math.floor(index / 26)
  }
  return reference
}

function numberFits(value: number): boolean {
  const absolute = Math.abs(value)
  return (absolute === 0 || (absolute >= 2.2250738585072014e-308 && absolute <= 9.99999999999999e307))
    && Number(value.toPrecision(15)) === value
}

function serialDate(value: string, format: ExportColumn['format']): number | undefined {
  if (!format || !(format === 'date' ? dateValue : dateTimeValue).safeParse(value).success) return undefined
  const time = Date.parse(value)
  if (!(time >= minExcelDate && time < maxExcelDate)) return undefined
  return (time - excelEpoch) / dayMs + (time >= excelLeapAdjustment ? 1 : 0)
}

function textCell(address: string, value: string, strings: SharedStrings): string {
  if (value.length > maxCellLength) throw new RangeError('Workbook cell exceeds the Excel text limit')
  const index = strings.index(value)
  return index === undefined
    ? `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`
    : `<c r="${address}" t="s"><v>${index}</v></c>`
}

function cell(address: string, value: EventData, format: ExportColumn['format'], strings: SharedStrings): string {
  if (value === null) return ''
  if (typeof value === 'boolean') return `<c r="${address}" t="b"><v>${Number(value)}</v></c>`
  if (typeof value === 'number' && numberFits(value)) return `<c r="${address}"><v>${value}</v></c>`
  if (typeof value === 'string') {
    const serial = serialDate(value, format)
    if (serial !== undefined) return `<c r="${address}" s="${format === 'date' ? 1 : 2}"><v>${serial}</v></c>`
  }
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return textCell(address, text, strings)
}

export async function* worksheet(
  table: Pick<ExportTable, 'columns' | 'rows'>, locale: string | undefined, strings: SharedStrings,
): AsyncGenerator<string> {
  if (table.columns.length > maxColumns) throw new RangeError('Workbook sheet exceeds the Excel column limit')
  const columns = prepareColumns(table.columns, locale).map((column, index) => ({
    ...column, reference: columnReference(index + 1), format: table.columns[index]?.format,
  }))
  yield `<worksheet xmlns="${spreadsheetNamespace}"><sheetData><row r="1">`
  yield columns.map(({ reference, label }) => textCell(`${reference}1`, label, strings)).join('')
  yield '</row>'
  let index = 1
  let buffer = ''
  for await (const row of table.rows) {
    index++
    if (index > maxRows) throw new RangeError('Workbook sheet exceeds the Excel row limit')
    buffer += `<row r="${index}">`
    for (const { reference, key, format } of columns) buffer += cell(`${reference}${index}`, cellValue(row, key), format, strings)
    buffer += '</row>'
    if (buffer.length >= textBufferThreshold) {
      yield buffer
      buffer = ''
    }
  }
  yield buffer + '</sheetData></worksheet>'
}
