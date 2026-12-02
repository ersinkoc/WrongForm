import { WfError } from '@wrongform/kernel'

export function* readCsvRecords(source: string): Generator<string[]> {
  const csv = source.startsWith('\uFEFF') ? source.slice(1) : source
  const cell = /"(?:[^"]|"")*"|[^",\r\n]*/yu
  let offset = 0
  let row: string[] = []
  while (offset <= csv.length) {
    cell.lastIndex = offset
    const raw = cell.exec(csv)?.[0]
    const end = cell.lastIndex
    const separator = csv[end]
    if (raw === undefined || (separator !== undefined && separator !== ',' && separator !== '\r' && separator !== '\n') ||
        (separator === '\r' && csv[end + 1] !== '\n')) {
      throw new WfError('validation.csv', 'The CSV file contains an invalid cell')
    }
    row.push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw)
    if (separator === ',') {
      offset = end + 1
      continue
    }
    yield row
    if (separator === undefined) break
    offset = end + (separator === '\r' ? 2 : 1)
    if (offset === csv.length) break
    row = []
  }
}
