import { v } from '@oxog/vld'
import type { DatasetProjection } from '@wrongform/engine/submission'
import { choicePropsSchema, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { datasetSchema } from '../../api/schemas/datasets.js'
import type { respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { unavailableContribution } from '../respondent/published-contributions.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import { readSelectedDatasetRows, searchDatasetRows } from './search.js'

const revisionSchema = v.object({ key: datasetSchema.shape.key, datasetId: datasetSchema.shape.id,
  version: datasetSchema.shape.activeVersion, revision: v.string(), archived: v.boolean() })
const sourceSchema = revisionSchema.extend({ columns: datasetSchema.shape.columns })
const revisionColumns = 'key, id AS "datasetId", active_version AS version, revision::text, archived_at IS NOT NULL AS archived'
export type DatasetRevision = v.infer<typeof revisionSchema>
const batchSize = 250
const maxOptions = 1_000
const maxResultBytes = 256 * 1024
const encoder = new TextEncoder()
type Option = v.infer<typeof respondentOptionsSchema>[number]
type Row = { readonly rowKey: string; readonly data: Readonly<Record<string, unknown>> }

export function unknownDatasetSource(): never {
  throw new WfError('respondent.source.not_found', 'The form data source was not found')
}

export async function publishedDatasetRevisions(tx: SqlExecutor, tenantId: string, schema: StoredRespondent['form']['schema']) {
  const keys = new Set<string>()
  for (const node of Object.values(schema.nodes)) {
    if (node.kind !== 'field' || node.props.optionsSource === undefined) continue
    const source = choicePropsSchema.safeParse({ optionsSource: node.props.optionsSource }).data?.optionsSource
    if (source?.kind === 'dataset') keys.add(source.datasetKey)
  }
  if (!keys.size) return []
  const rows = await tx.query(`SELECT ${revisionColumns} FROM core.datasets
    WHERE tenant_id = $1 AND key = ANY($2::text[]) ORDER BY id FOR SHARE`, [tenantId, [...keys]])
  return rows.map(row => revisionSchema.parse(row))
}

async function activeSource(tx: SqlExecutor, tenantId: string, { source }: DatasetProjection, expected?: DatasetRevision | null) {
  const [record] = await tx.query(`
    SELECT ${revisionColumns}, columns FROM core.datasets WHERE tenant_id = $1 AND key = $2 FOR SHARE
  `, [tenantId, source.datasetKey])
  const current = record && sourceSchema.parse(record)
  if (expected !== undefined && (expected?.datasetId !== current?.datasetId || expected?.version !== current?.version
    || expected?.revision !== current?.revision || expected?.archived !== current?.archived)) {
    throw new WfError('conflict.submission_stale', 'The form data source changed while validating')
  }
  if (!current || current.archived) return unknownDatasetSource()
  const { datasetId, version, columns } = current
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
    yield* options.filter(option => option.value.trim() && Object.values(option.label).some(label => label.trim()))
    const last = rows.at(-1)
    if (!last || rows.length < batchSize) return
    after = last.rowKey
  }
}

async function findSelected(tx: SqlExecutor, tenantId: string, source: Awaited<ReturnType<typeof activeSource>>,
  projection: DatasetProjection, signal: AbortSignal) {
  const selected = selectedValues(projection.selected, source.type)
  const chosen = new Map<string, Option>()
  if (!selected.length) return chosen
  for await (const option of projectRows(after => readSelectedDatasetRows(tx, tenantId, source, selected, after, batchSize), projection, signal)) {
    if (!chosen.has(option.value)) chosen.set(option.value, option)
    if (chosen.size === selected.length) break
  }
  return chosen
}

export async function submittedDatasetOptions(tx: SqlExecutor, tenantId: string, projection: DatasetProjection,
  expected: DatasetRevision | null, signal: AbortSignal) {
  const source = await activeSource(tx, tenantId, projection, expected)
  return [...(await findSelected(tx, tenantId, source, projection, signal)).values()]
}

export async function respondentDatasetOptions(tx: SqlExecutor, tenantId: string, projection: DatasetProjection, q: string, signal: AbortSignal) {
  const source = await activeSource(tx, tenantId, projection)
  const selected = await findSelected(tx, tenantId, source, projection, signal)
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

  for (const option of selected.values()) if (!include(option)) break
  if (chosen.size < maxOptions) {
    for await (const option of projectRows(after => searchDatasetRows(tx, tenantId, projection.source, { q, after, limit: batchSize }), projection, signal)) {
      if (!include(option) || chosen.size === maxOptions) break
    }
  }
  return [...chosen.values()]
}
