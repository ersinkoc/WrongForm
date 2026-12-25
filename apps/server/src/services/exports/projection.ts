import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FieldNode, FormSchema, Node, NodeId } from '@wrongform/builder-core'
import type { QueryField } from '@wrongform/builder-core/query'
import { resolveText, textSchema, WfError } from '@wrongform/kernel'
import type { ExportColumn, ExportRow } from '@wrongform/kernel'
import type { submissionSummarySchema } from '../../api/schemas/submissions.js'
import type { enabledFields } from '../builder-catalog/contributions.js'

type PublicSummary = v.infer<typeof submissionSummarySchema>
type OptionalSummary = Omit<PublicSummary, 'id' | 'number' | 'createdAt' | 'updatedAt' | 'meta'>
type Summary = Pick<PublicSummary, 'id' | 'number'> & { readonly [Key in keyof OptionalSummary]?: OptionalSummary[Key] | undefined } & {
  readonly createdAt?: string | Date | undefined
  readonly updatedAt?: string | Date | undefined
  readonly meta?: Partial<PublicSummary['meta']> | undefined
  readonly questionMs?: Readonly<Record<string, number>> | null | undefined
}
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

type PublicationFields = ReadonlyMap<FieldNode['id'], PublicationField>
type RepeatNode = Extract<Node, { readonly kind: 'repeat' }>

export interface ExportRepeat {
  readonly node: RepeatNode
  readonly path: readonly string[]
  readonly name: string
  readonly fields: PublicationFields
}

interface ProjectionSource {
  readonly fields: PublicationFields
  readonly repeats?: ReadonlyMap<RepeatNode['id'], ExportRepeat>
  readonly tracksTime?: boolean
}

export interface ExportPublication extends ProjectionSource {
  readonly repeats: ReadonlyMap<RepeatNode['id'], ExportRepeat>
}

interface ColumnGroup {
  readonly columns: readonly ExportColumn[]
  readonly write: (output: Record<string, Cell>, row: ExportSubmission, publication: ProjectionSource) => void
}

interface Projection {
  readonly columns: readonly ExportColumn[]
  readonly groups: readonly ColumnGroup[]
}

function metadata(key: Exclude<QueryField, `values.${string}`>, label: ExportColumn['label'], read: (row: Summary) => Cell | undefined,
  format?: ExportColumn['format']): readonly [string, ColumnGroup] {
  return [key, { columns: [{ key, label, ...(format && { format }) }], write(output, { summary }) { output[key] = read(summary) ?? null } }]
}

function isoTime(value: string | Date | undefined) { return typeof value === 'string' ? value : value?.toISOString() }

const metadataGroups = [
  metadata('number', { en: 'Response number', tr: 'Yanıt numarası' }, row => row.number),
  metadata('status', { en: 'Status', tr: 'Durum' }, row => row.status),
  metadata('createdAt', { en: 'Received', tr: 'Alınma zamanı' }, row => isoTime(row.createdAt), 'datetime'),
  metadata('updatedAt', { en: 'Updated', tr: 'Güncellenme zamanı' }, row => isoTime(row.updatedAt), 'datetime'),
  metadata('assignee', { en: 'Assignee', tr: 'Sorumlu' }, row => row.assigneeId),
  metadata('tags', { en: 'Tags', tr: 'Etiketler' }, row => row.tags),
  metadata('respondentEmail', { en: 'Respondent email', tr: 'Yanıtlayan e-posta adresi' }, row => row.respondentEmail),
  metadata('version', { en: 'Publication version', tr: 'Yayın sürümü' }, row => row.version),
  metadata('meta.locale', { en: 'Language', tr: 'Dil' }, row => row.meta?.locale),
  metadata('meta.country', { en: 'Country', tr: 'Ülke' }, row => row.meta?.country),
  metadata('meta.device', { en: 'Device', tr: 'Cihaz' }, row => row.meta?.device),
  metadata('meta.source', { en: 'Source', tr: 'Kaynak' }, row => row.meta?.source),
  metadata('meta.timeLimit', { en: 'Time limit', tr: 'Süre sınırı' }, row => row.meta?.timeLimit),
] as const
export const defaultExportMetadata = ['number', 'status', 'createdAt'] as const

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

export function compileExportPublication(schema: FormSchema, definitions: readonly Definition[], locale: string,
  protectedFields?: ReadonlySet<QueryField>): ExportPublication {
  const fields = new Map(definitions.map(definition => [definition.entry.fullName, definition]))
  const repeats = new Map<RepeatNode['id'], ExportRepeat>()
  function scope(roots: readonly NodeId[], ancestors: readonly RepeatNode[], result: Map<FieldNode['id'], PublicationField>) {
    for (const node of nodesInScope(schema.nodes, roots)) {
      if (node.kind === 'field' && !node.sensitive && !protectedFields?.has(`values.${node.key}`)) {
        result.set(node.id, publicationField(node, fields.get(node.type), locale))
      }
      if (node.kind !== 'repeat') continue
      const path = [...ancestors, node]
      const repeated = new Map<FieldNode['id'], PublicationField>()
      repeats.set(node.id, {
        node, fields: repeated, path: path.map(part => part.key),
        name: path.map(part => resolveText(part.label ?? {}, locale, schema.settings.defaultLocale) || part.key).join(' / '),
      })
      scope(node.children, path, repeated)
    }
  }
  const main = new Map<FieldNode['id'], PublicationField>()
  scope(schema.pages.flatMap(page => page.children), [], main)
  return { fields: main, repeats, ...(schema.settings.timing?.trackQuestions && { tracksTime: true }) }
}

function secondsLabel(label: ExportColumn['label']): ExportColumn['label'] {
  return Object.fromEntries(Object.entries(label).map(([locale, text]) => [locale, `${text} · ${locale.split('-')[0] === 'tr' ? 'Süre (sn)' : 'Time (s)'}`]))
}

function fieldGroup(field: PublicationField, tracksTime = false): ColumnGroup {
  const suffixes = [...field.indices.keys()]
  const timeKey = `values.${field.node.key}.$seconds`
  return {
    columns: tracksTime ? [...field.columns, { key: timeKey, label: secondsLabel(field.node.label ?? { en: field.node.key }) }] : field.columns,
    write(output, { values, summary }, publication) {
      if (tracksTime) {
        const ms = summary.questionMs?.[field.node.id]
        output[timeKey] = ms === undefined ? null : Math.round(ms / 100) / 10
      }
      const original = publication.fields.get(field.node.id)
      const compatible = original?.node.type === field.node.type ? original : undefined
      const key = compatible?.node.key
      const cells = compatible && compatible.read(key && Object.hasOwn(values, key) ? values[key] : undefined)
      let index = 0
      for (const column of field.columns) {
        const source = compatible === field ? index : compatible?.indices.get(suffixes[index] ?? '') ?? -1
        output[column.key] = cells?.[source] ?? null
        index++
      }
    },
  }
}

function repeatCountGroup(repeat: ExportRepeat): readonly [string, ColumnGroup] {
  const key = `values.${repeat.node.key}.$count`
  return [key, {
    columns: [{ key, label: { en: `${repeat.name} count`, tr: `${repeat.name} sayısı` } }],
    write(output, { values }, publication) {
      const original = publication.repeats?.get(repeat.node.id)
      const sourceKey = original?.path.length === 1 ? original.node.key : undefined
      const items = sourceKey && Object.hasOwn(values, sourceKey) ? values[sourceKey] : undefined
      output[key] = Array.isArray(items) ? items.length : 0
    },
  }]
}

export function createExportProjection(publication: ProjectionSource, selected?: readonly QueryField[]): Projection {
  const fields = [...publication.fields.values()].map(field => [`values.${field.node.key}`, fieldGroup(field, publication.tracksTime)] as const)
  const repeats = [...(publication.repeats?.values() ?? [])].filter(repeat => repeat.path.length === 1).map(repeatCountGroup)
  const available = new Map<string, ColumnGroup>([...metadataGroups, ...fields, ...repeats])
  const keys = selected ?? [...defaultExportMetadata, ...fields.map(([key]) => key)]
  const groups = keys.map(key => {
    const group = available.get(key)
    if (!group || group.columns.length === 0) throw new WfError('validation.export_columns', 'The export contains an unavailable column')
    return group
  })
  return { groups, columns: groups.flatMap(group => group.columns) }
}

export function projectExportRow(projection: Projection, original: ProjectionSource, row: ExportSubmission): ExportRow {
  const output: Record<string, Cell> = {}
  for (const group of projection.groups) group.write(output, row, original)
  return output
}
