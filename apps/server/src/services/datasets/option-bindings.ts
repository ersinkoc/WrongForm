import { v } from '@oxog/vld'
import type { DraftCheckIssue } from '@wrongform/builder-core'
import { choicePropsSchema } from '@wrongform/kernel'
import type { formSchema, SqlExecutor } from '@wrongform/kernel'
import { datasetSchema } from '../../api/schemas/datasets.js'

const metadata = datasetSchema.pick({ key: true, columns: true })
type Source = Extract<NonNullable<v.infer<typeof choicePropsSchema>['optionsSource']>, { kind: 'dataset' }>

export function datasetOptionBindings(schema: v.infer<typeof formSchema>) {
  return Object.values(schema.nodes).flatMap(node => {
    if (node.kind !== 'field' || !Object.hasOwn(node.props, 'optionsSource')) return []
    const source = choicePropsSchema.safeParse({ optionsSource: node.props.optionsSource }).data?.optionsSource
    return source?.kind === 'dataset' ? [{ id: node.id, source }] : []
  })
}

export function datasetOptionColumns(columns: v.infer<typeof metadata>['columns'], source: Source) {
  return {
    value: columns.find(column => column.key === source.valueColumn && column.type !== 'boolean'),
    label: columns.find(column => column.key === source.labelColumn && column.type === 'string'),
  }
}

export async function inspectDatasetBindings(tx: SqlExecutor, tenantId: string, schema: v.infer<typeof formSchema>, lock = false): Promise<DraftCheckIssue[]> {
  const bindings = datasetOptionBindings(schema)
  if (!bindings.length) return []
  const keys = [...new Set(bindings.map(({ source }) => source.datasetKey))]
  const rows = await tx.query(`SELECT key, columns FROM core.datasets
    WHERE tenant_id = $1 AND key = ANY($2::text[]) AND archived_at IS NULL ORDER BY id ${lock ? 'FOR SHARE' : ''}`, [tenantId, keys])
  const byKey = new Map(rows.map(row => {
    const { key, columns } = metadata.parse(row)
    return [key, columns] as const
  }))
  const issues: DraftCheckIssue[] = []
  for (const { id, source } of bindings) {
    const path = ['nodes', id, 'props', 'optionsSource']
    const columns = byKey.get(source.datasetKey)
    if (!columns) {
      issues.push({ code: 'dataset.unavailable', severity: 'error', path: [...path, 'datasetKey'], message: 'Select an active dataset in this organization.' })
      continue
    }
    const { value, label } = datasetOptionColumns(columns, source)
    if (!value) issues.push({ code: 'dataset.value_column', severity: 'error', path: [...path, 'valueColumn'],
      message: 'Select a text, number, or date column for option values.' })
    if (!label) issues.push({ code: 'dataset.label_column', severity: 'error', path: [...path, 'labelColumn'],
      message: 'Select a text column for option labels.' })
  }
  return issues
}
