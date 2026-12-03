import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FieldNode, FormSchema } from '@wrongform/builder-core'
import type { QueryField } from '@wrongform/builder-core/query'
import { textSchema, WfError } from '@wrongform/kernel'
import type { ExportColumn, ExportRow } from '@wrongform/kernel'
import type { submissionSummarySchema } from '../../api/schemas/submissions.js'
import type { enabledFields } from '../builder-catalog/contributions.js'

type Summary = v.infer<typeof submissionSummarySchema>
type Cell = ExportRow[string]
type Definition = ReturnType<typeof enabledFields>[number]

export interface ExportSubmission {
  readonly summary: Summary
  readonly values: Readonly<Record<string, unknown>>
}

const component = v.object({ suffix: v.string(), label: textSchema })
const components = v.array(component)
  .refine(items => new Set(items.map(item => item.suffix)).size === items.length, 'Expected distinct export components')
const scalarCells = v.array(v.union([v.string(), v.number(), v.boolean(), v.null()]))
const jsonCell = v.json<Cell>()
const fieldExport = v.object({
  columns: v.custom<(node: FieldNode, props: unknown) => unknown>(value => typeof value === 'function'),
  cells: v.custom<(value: unknown, props: unknown, locale: string) => unknown>(value => typeof value === 'function'),
})

interface PublicationField {
  readonly node: FieldNode
  readonly columns: readonly ExportColumn[]
  readonly indices: ReadonlyMap<string, number>
  readonly read: (value: unknown) => readonly Cell[]
}

type Publication = ReadonlyMap<FieldNode['id'], PublicationField>

interface ColumnGroup {
  readonly columns: readonly ExportColumn[]
  readonly read: (row: ExportSubmission, publication: Publication) => readonly Cell[]
}

interface Projection {
  readonly columns: readonly ExportColumn[]
  readonly groups: readonly ColumnGroup[]
}

function metadata(key: Exclude<QueryField, `values.${string}`>, label: ExportColumn['label'], read: (row: Summary) => Cell,
  format?: ExportColumn['format']): readonly [string, ColumnGroup] {
  return [key, { columns: [{ key, label, ...(format && { format }) }], read: ({ summary }) => [read(summary)] }]
}

const metadataGroups = [
  metadata('number', { en: 'Response number', tr: 'Yanıt numarası' }, row => row.number),
  metadata('status', { en: 'Status', tr: 'Durum' }, row => row.status),
  metadata('createdAt', { en: 'Received', tr: 'Alınma zamanı' }, row => row.createdAt, 'datetime'),
  metadata('updatedAt', { en: 'Updated', tr: 'Güncellenme zamanı' }, row => row.updatedAt, 'datetime'),
  metadata('assignee', { en: 'Assignee', tr: 'Sorumlu' }, row => row.assigneeId),
  metadata('tags', { en: 'Tags', tr: 'Etiketler' }, row => row.tags),
  metadata('respondentEmail', { en: 'Respondent email', tr: 'Yanıtlayan e-posta adresi' }, row => row.respondentEmail),
  metadata('version', { en: 'Publication version', tr: 'Yayın sürümü' }, row => row.version),
  metadata('meta.locale', { en: 'Language', tr: 'Dil' }, row => row.meta.locale),
  metadata('meta.country', { en: 'Country', tr: 'Ülke' }, row => row.meta.country),
  metadata('meta.device', { en: 'Device', tr: 'Cihaz' }, row => row.meta.device),
  metadata('meta.source', { en: 'Source', tr: 'Kaynak' }, row => row.meta.source),
] as const
const defaultMetadata = ['number', 'status', 'createdAt'] as const

function publicationField(node: FieldNode, definition: Definition | undefined, locale: string): PublicationField {
  const entry = definition?.version === node.typeVersion ? definition.entry : undefined
  const props = entry ? definition?.propsSchema.safeParse(node.props) : undefined
  const contribution = fieldExport.safeParse(entry && 'export' in entry ? entry.export : undefined).data
  const declaredType = entry && 'exprType' in entry ? entry.exprType : undefined
  const expressionType: unknown = typeof declaredType === 'function' && props?.success ? declaredType(props.data) : declaredType
  const format = expressionType === 'date' || expressionType === 'datetime' ? expressionType : undefined
  const baseKey = `values.${node.key}`
  if (!contribution || !props?.success) {
    return {
      node, columns: [{ key: baseKey, label: node.label ?? { en: node.key }, ...(format && { format }) }],
      indices: new Map([['', 0]]), read: value => [jsonCell.parse(value ?? null)],
    }
  }
  const slots = components.parse(contribution.columns(node, props.data))
  const indices = new Map(slots.map(({ suffix }, index) => [suffix, index]))
  return {
    node, indices,
    columns: slots.map(({ suffix, label }) => ({ key: suffix ? `${baseKey}.${suffix}` : baseKey, label, ...(format && { format }) })),
    read: value => scalarCells.parse(contribution.cells(value, props.data, locale)),
  }
}

export function compileExportPublication(schema: FormSchema, definitions: readonly Definition[], locale: string): Publication {
  const fields = new Map(definitions.map(definition => [definition.entry.fullName, definition]))
  const publication = new Map<FieldNode['id'], PublicationField>()
  for (const node of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (node.kind === 'field' && !node.sensitive) publication.set(node.id, publicationField(node, fields.get(node.type), locale))
  }
  return publication
}

function fieldGroup(field: PublicationField): ColumnGroup {
  return {
    columns: field.columns,
    read({ values }, publication) {
      const original = publication.get(field.node.id)
      if (!original || original.node.type !== field.node.type) return []
      const key = original.node.key
      const result = original.read(Object.hasOwn(values, key) ? values[key] : undefined)
      if (original === field) return result
      return [...field.indices.keys()].map(suffix => result[original.indices.get(suffix) ?? -1] ?? null)
    },
  }
}

export function createExportProjection(publication: Publication, selected?: readonly QueryField[]): Projection {
  const fields = [...publication.values()].map(field => [`values.${field.node.key}`, fieldGroup(field)] as const)
  const available = new Map<string, ColumnGroup>([...metadataGroups, ...fields])
  const keys = selected ?? [...defaultMetadata, ...fields.map(([key]) => key)]
  const groups = keys.map(key => {
    const group = available.get(key)
    if (!group || group.columns.length === 0) throw new WfError('validation.export_columns', 'The export contains an unavailable column')
    return group
  })
  return { groups, columns: groups.flatMap(group => group.columns) }
}

export function projectExportRow(projection: Projection, original: Publication, row: ExportSubmission): ExportRow {
  return Object.fromEntries(projection.groups.flatMap(group => {
    const cells = group.read(row, original)
    return group.columns.map(({ key }, index) => [key, cells[index] ?? null])
  }))
}
