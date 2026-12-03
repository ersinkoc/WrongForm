import type { QueryField } from '@wrongform/builder-core/query'
import type { ExportColumn, ExportRow, ExportTable } from '@wrongform/kernel'
import { createExportProjection, projectExportRow } from './projection.js'
import type { ExportPublication, ExportRepeat, ExportSubmission } from './projection.js'

interface VersionedSubmission extends ExportSubmission {
  readonly publication: ExportPublication
}

type ReadSubmissions = () => AsyncIterable<VersionedSubmission>
type Projection = ReturnType<typeof createExportProjection>

interface RepeatGroup {
  readonly source: ExportRepeat
  readonly key: string
  readonly projection: Projection
}

interface ExportTableOptions {
  readonly columns?: readonly QueryField[]
  readonly repeat?: 'rows' | 'tables'
}

export interface ExportTables {
  readonly columns: readonly ExportColumn[]
  readonly rows: AsyncIterable<ExportRow>
  readonly tables?: AsyncIterable<ExportTable>
}

const positionColumn = { key: 'repeat.position', label: { en: 'Item position', tr: 'Öğe sırası' } } satisfies ExportColumn
const groupColumn = { key: 'repeat.group', label: { en: 'Repeat group', tr: 'Tekrar grubu' } } satisfies ExportColumn
const responseColumns = [
  { key: 'responseId', label: { en: 'Response ID', tr: 'Yanıt kimliği' } },
  { key: 'number', label: { en: 'Response number', tr: 'Yanıt numarası' } },
  positionColumn,
] satisfies readonly ExportColumn[]

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function* items(values: ExportSubmission['values'], path: readonly string[], position = ''): Generator<{
  readonly values: ExportSubmission['values']; readonly position: string
}> {
  const [key, ...remaining] = path
  if (key === undefined) {
    yield { values, position }
    return
  }
  const children: unknown = Object.hasOwn(values, key) ? values[key] : undefined
  if (!Array.isArray(children)) return
  for (const [index, child] of children.entries()) {
    if (isRecord(child)) yield* items(child, remaining, position ? `${position}.${index + 1}` : String(index + 1))
  }
}

function* groupItems(group: RepeatGroup, row: VersionedSubmission) {
  const original = row.publication.repeats.get(group.source.node.id)
  if (!original || original.node.type !== group.source.node.type) return
  for (const { values, position } of items(row.values, original.path)) {
    yield { position, cells: projectExportRow(group.projection, original, { summary: row.summary, values }) }
  }
}

async function* mainRows(projection: Projection, read: ReadSubmissions): AsyncGenerator<ExportRow> {
  for await (const row of read()) yield projectExportRow(projection, row.publication, row)
}

async function* tableRows(group: RepeatGroup, read: ReadSubmissions): AsyncGenerator<ExportRow> {
  for await (const row of read()) {
    for (const { position, cells } of groupItems(group, row)) {
      yield { responseId: row.summary.id, number: row.summary.number, 'repeat.position': position, ...cells }
    }
  }
}

async function* repeatTables(groups: readonly RepeatGroup[], read: ReadSubmissions): AsyncGenerator<ExportTable> {
  for (const group of groups) {
    yield { name: group.source.name, columns: [...responseColumns, ...group.projection.columns], rows: tableRows(group, read) }
  }
}

async function* joinedRows(projection: Projection, groups: readonly RepeatGroup[], columns: readonly ExportColumn[],
  read: ReadSubmissions): AsyncGenerator<ExportRow> {
  const empty = Object.fromEntries(columns.map(({ key }) => [key, null]))
  for await (const row of read()) {
    const main = { ...projectExportRow(projection, row.publication, row), ...empty }
    let hasItems = false
    for (const group of groups) {
      for (const { position, cells } of groupItems(group, row)) {
        hasItems = true
        const values = Object.fromEntries(Object.entries(cells).map(([key, cell]) => [`repeat.${group.key}.${key}`, cell]))
        yield { ...main, ...values, 'repeat.group': group.key, 'repeat.position': position }
      }
    }
    if (!hasItems) yield { ...main, 'repeat.group': null, 'repeat.position': null }
  }
}

export function createExportTables(publication: ExportPublication, read: ReadSubmissions, options: ExportTableOptions,
  readMain = read): ExportTables {
  const main = createExportProjection(publication, options.columns)
  if (!options.repeat) return { columns: main.columns, rows: mainRows(main, readMain) }
  const groups = [...publication.repeats.values()].flatMap(source => {
    const fields = [...source.fields.values()].map(({ node }) => `values.${node.key}` as const)
    return fields.length > 0 ? [{ source, key: source.path.join('.'), projection: createExportProjection(source, fields) }] : []
  })
  if (options.repeat === 'tables') return { columns: main.columns, rows: mainRows(main, readMain), tables: repeatTables(groups, read) }
  const extra = groups.flatMap(group => group.projection.columns.map(column => ({ ...column, key: `repeat.${group.key}.${column.key}` })))
  return { columns: [...main.columns, groupColumn, positionColumn, ...extra], rows: joinedRows(main, groups, extra, readMain) }
}
