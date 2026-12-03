import { v } from '@oxog/vld'
import type { DatasetProjection } from '@wrongform/engine/submission'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { datasetSchema } from '../../api/schemas/datasets.js'
import type { respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { unavailableContribution } from '../respondent/published-contributions.js'
import { readSelectedDatasetRows, searchDatasetRows } from './search.js'

const sourceSchema = v.object({ datasetId: datasetSchema.shape.id, version: datasetSchema.shape.activeVersion, columns: datasetSchema.shape.columns })
const batchSize = 250
const maxOptions = 1_000
const maxResultBytes = 256 * 1024
const encoder = new TextEncoder()
type Option = v.infer<typeof respondentOptionsSchema>[number]
type Row = { readonly rowKey: string; readonly data: Readonly<Record<string, unknown>> }

export function unknownDatasetSource(): never {
  throw new WfError('respondent.source.not_found', 'The form data source was not found')
}

async function activeSource(tx: SqlExecutor, tenantId: string, { source }: DatasetProjection) {
  const [record] = await tx.query(`
    SELECT id AS "datasetId", active_version AS version, columns FROM core.datasets
    WHERE tenant_id = $1 AND key = $2 AND archived_at IS NULL FOR SHARE
  `, [tenantId, source.datasetKey])
  if (!record) return unknownDatasetSource()
  const { datasetId, version, columns } = sourceSchema.parse(record)
  const value = columns.find(column => column.key === source.valueColumn)
  if (!value || value.type === 'boolean' || !columns.some(column => column.key === source.labelColumn && column.type === 'string')) {
    return unknownDatasetSource()
  }
  return { datasetId, version, valueColumn: value.key, type: value.type }
}

function selectedValues(selected: readonly string[], type: 'string' | 'date' | 'number'): (string | number)[] {
  const unique = [...new Set(selected)]
  if (unique.length > maxOptions) throw new WfError('validation.dataset_selection', 'Select up to 1,000 dataset options')
  if (type !== 'number') return unique.filter(value => !/[\0\uD800-\uDFFF]/u.test(value))
  return unique.flatMap(value => {
    const number = Number(value)
    return Number.isFinite(number) && String(number) === value ? [number] : []
  })
}

async function* projectRows(read: (after: string | null) => Promise<readonly Row[]>,
  { project }: DatasetProjection, signal: AbortSignal): AsyncGenerator<Option> {
  let after: string | null = null
  for (;;) {
    if (signal.aborted) return unavailableContribution()
    const rows = await read(after)
    const options = project(rows.map(row => row.data))
    if (signal.aborted || options === null) return unavailableContribution()
    yield* options
    const last = rows.at(-1)
    if (!last || rows.length < batchSize) return
    after = last.rowKey
  }
}

export async function respondentDatasetOptions(tx: SqlExecutor, tenantId: string, projection: DatasetProjection, q: string, signal: AbortSignal) {
  const source = await activeSource(tx, tenantId, projection)
  const selected = selectedValues(projection.selected, source.type)
  const chosen = new Map<string, Option>()
  let bytes = 2

  function include(option: Option): boolean {
    if (chosen.has(option.value)) return true
    const size = encoder.encode(JSON.stringify(option)).length + 1
    if (size + 2 > maxResultBytes) return true
    if (bytes + size > maxResultBytes) return false
    chosen.set(option.value, option)
    bytes += size
    return true
  }

  if (selected.length > 0) {
    for await (const option of projectRows(after => readSelectedDatasetRows(tx, tenantId, source, selected, after, batchSize), projection, signal)) {
      include(option)
      if (chosen.size === selected.length) break
    }
  }
  if (chosen.size < maxOptions) {
    for await (const option of projectRows(after => searchDatasetRows(tx, tenantId, projection.source, { q, after, limit: batchSize }), projection, signal)) {
      if (!include(option) || chosen.size === maxOptions) break
    }
  }
  return [...chosen.values()]
}
