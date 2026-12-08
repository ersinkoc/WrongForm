import { v } from '@oxog/vld'
import type { ExportColumn, ExportRow, ExportTable, WrongformKernel } from '@wrongform/kernel'
import type { ExportTables } from './repeat.js'

interface ExportHookScope {
  readonly tenantId: string
  readonly formId: string
  readonly workspaceId: string
  readonly versionId: string
  readonly requestId?: string
}

const cellList = v.array(v.json<ExportRow[string]>())

type HookPipeline = WrongformKernel['hooks']

export function mapExportRows(selection: ExportTables,
  rows: (source: AsyncIterable<ExportRow>, columns: readonly ExportColumn[]) => AsyncIterable<ExportRow>): ExportTables {
  async function* tables(source: AsyncIterable<ExportTable>): AsyncGenerator<ExportTable> {
    for await (const table of source) yield { ...table, rows: rows(table.rows, table.columns) }
  }
  return { ...selection, rows: rows(selection.rows, selection.columns), ...(selection.tables && { tables: tables(selection.tables) }) }
}

export function applyExportRowHook(selection: ExportTables, hooks: HookPipeline, plugins: ReadonlySet<string>,
  { tenantId, formId, workspaceId, versionId, requestId }: ExportHookScope): ExportTables {
  const invocation = { tenantId, ...(requestId && { requestId }) }
  const form = { id: formId, workspaceId, versionId }
  async function* rows(source: AsyncIterable<ExportRow>, columns: readonly ExportColumn[]): AsyncGenerator<ExportRow> {
    const header = columns.map(column => ({ ...column }))
    for await (const record of source) {
      const row = columns.map(({ key }) => record[key] ?? null)
      const patched = await hooks.run('export.row', { form, columns: header, row }, invocation, plugins)
      if (patched.row === row) { yield record; continue }
      const cells = cellList.safeParse(patched.row)
      if (!cells.success || cells.data.length !== columns.length) { yield record; continue }
      yield Object.fromEntries(columns.map(({ key }, index) => [key, cells.data[index] ?? null]))
    }
  }
  return mapExportRows(selection, rows)
}
