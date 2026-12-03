import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { datasetSchema } from '../../api/schemas/datasets.js'

export type DatasetImportDefinition = Pick<v.infer<typeof datasetSchema>, 'columns' | 'rowKeyColumn'>
export type DatasetImportFormat = 'csv' | 'json'

type Cell = string | number | boolean | null
export type DatasetImportRow = { readonly rowKey: string; readonly data: Record<string, Cell> }
type ColumnType = DatasetImportDefinition['columns'][number]['type']

const maxColumns = 64
export const datasetRowLimit = 100_000
const dataRow = v.record(v.union([v.string(), v.number(), v.boolean(), v.null()]))
const cellSchemas = {
  string: v.string().refine(value => !/[\0\uD800-\uDFFF]/u.test(value), 'Expected valid UTF-8 text.'),
  number: v.number().refine(Number.isFinite, 'Expected a finite number.'),
  boolean: v.boolean(),
  date: v.iso.date(),
}
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u

function invalidRow(row: number, message: string, key?: string): never {
  const code = 'validation.dataset_row'
  const path = key === undefined ? ['rows', row] : ['rows', row, key]
  throw new WfError(code, 'The dataset import contains an invalid row', { issues: [{ code, message, path }] })
}

function readCsvCell(text: string, start: number, row: number): { readonly value: string; readonly end: number } {
  if (text[start] !== '"') {
    let end = start
    for (; end < text.length; end++) {
      const current = text[end]
      if (current === ',' || current === '\r' || current === '\n') break
      if (current === '"') return invalidRow(row, 'Use quotes around cells that contain a quote.')
    }
    return { value: text.slice(start, end), end }
  }
  let begin = start + 1
  let value = ''
  for (;;) {
    const quote = text.indexOf('"', begin)
    if (quote < 0) return invalidRow(row, 'The quoted CSV cell is incomplete.')
    value += text.slice(begin, quote)
    if (text[quote + 1] !== '"') return { value, end: quote + 1 }
    value += '"'
    begin = quote + 2
  }
}

function* csvRecords(text: string): Generator<string[]> {
  let index = 0
  for (let row = 1; index < text.length; row++) {
    const cells: string[] = []
    for (;;) {
      if (cells.length === maxColumns) return invalidRow(row, 'The CSV row has too many columns.')
      const { value, end } = readCsvCell(text, index, row)
      cells.push(value)
      index = end
      const next = text[index]
      if (next === ',') { index++; continue }
      if (next === '\r' && text[index + 1] === '\n') index += 2
      else if (next === '\n') index++
      else if (next !== undefined) return invalidRow(row, 'Expected a comma or end of record after the cell.')
      break
    }
    yield cells
  }
}

function* csvRows(text: string, columns: ReadonlySet<string>): Generator<unknown> {
  const records = csvRecords(text)
  const { value: header, done } = records.next()
  if (done || header.length !== columns.size || new Set(header).size !== columns.size || !header.every(key => columns.has(key))) {
    return invalidRow(1, 'The CSV header must list every declared column key once.')
  }
  let row = 1
  for (const cells of records) {
    row++
    if (cells.length !== header.length) return invalidRow(row, 'The CSV row has a different number of cells than its header.')
    yield Object.fromEntries(header.map((key, index) => [key, cells[index]]))
  }
}

function jsonRows(text: string): Iterable<unknown> {
  let input: unknown
  try { input = JSON.parse(text) } catch { return invalidRow(1, 'The import must contain a JSON array of records.') }
  if (!Array.isArray(input)) return invalidRow(1, 'The import must contain a JSON array of records.')
  if (input.length > datasetRowLimit) return invalidRow(datasetRowLimit + 1, 'The dataset row limit is 100,000.')
  return input
}

function csvValue(value: Cell, type: ColumnType): Cell {
  if (typeof value !== 'string' || type === 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return null
  if (type === 'number' && decimal.test(trimmed)) return Number(trimmed)
  if (type === 'boolean' && /^(?:true|false)$/iu.test(trimmed)) return trimmed.toLowerCase() === 'true'
  return trimmed
}

export function* parseDatasetRows(text: string, format: DatasetImportFormat, definition: DatasetImportDefinition): Generator<DatasetImportRow> {
  const source = text.startsWith('\ufeff') ? text.slice(1) : text
  const columns = new Set(definition.columns.map(column => column.key))
  const records = format === 'csv' ? csvRows(source, columns) : jsonRows(source)
  let row = format === 'csv' ? 1 : 0
  let count = 0
  const keys = new Set<string>()
  for (const input of records) {
    row++
    if (++count > datasetRowLimit) return invalidRow(row, 'The dataset row limit is 100,000.')
    const decoded = dataRow.safeParse(input)
    if (!decoded.success || Object.keys(decoded.data).some(key => !columns.has(key))) {
      return invalidRow(row, 'Use only declared columns and scalar cell values.')
    }
    const data: Record<string, Cell> = {}
    for (const column of definition.columns) {
      const supplied = decoded.data[column.key] ?? null
      const converted = format === 'csv' ? csvValue(supplied, column.type) : supplied
      if (converted === null) { data[column.key] = null; continue }
      const parsed = cellSchemas[column.type].safeParse(converted)
      if (!parsed.success) return invalidRow(row, 'The cell has the wrong type or format.', column.key)
      data[column.key] = parsed.data
    }
    const key = data[definition.rowKeyColumn]
    const rowKey = key == null ? '' : String(key)
    if (!rowKey.trim() || rowKey.length > 512) return invalidRow(row, 'Enter a row key of up to 512 characters.', definition.rowKeyColumn)
    if (keys.has(rowKey)) return invalidRow(row, 'Duplicate row key in the import.', definition.rowKeyColumn)
    keys.add(rowKey)
    yield { rowKey, data }
  }
}
