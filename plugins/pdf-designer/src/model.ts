import { v } from '@oxog/vld'
import { dataKeySchema, exprSchema, fileRefSchema, printSettingsSchema, textSchema } from '@wrongform/plugin-sdk'

const maxDepth = 8
const maxBlocks = 400
const maxBlockList = 100
const maxColumns = 12
const color = v.string().regex(/^#[0-9a-f]{6}$/iu)
const pointSize = v.number().finite().min(6).max(72)
const millimeters = v.number().finite().positive().max(500)
const widthPercentage = v.number().finite().positive().max(100)
const alignment = v.enum(['start', 'center', 'end'])
const textStyle = v.strictObject({
  bold: v.boolean().exactOptional(),
  italic: v.boolean().exactOptional(),
  sizePt: pointSize.exactOptional(),
  color: color.exactOptional(),
})
const imageSource = v.union([
  v.strictObject({ fileId: fileRefSchema.shape.fileId }),
  v.strictObject({ fieldKey: dataKeySchema }),
  v.strictObject({ tenantLogo: v.literal(true) }),
])
const tableColumn = v.strictObject({ header: textSchema, value: exprSchema, widthPct: widthPercentage,
  align: alignment.exactOptional() })
const tableTotals = v.strictObject({ label: textSchema, value: exprSchema })
const repeatSource = v.strictObject({ repeatKey: dataKeySchema })

function fillsWidth(widths: readonly number[]) {
  return Math.abs(widths.reduce((sum, width) => sum + width, 0) - 100) < 0.000_001
}

const leaf = v.discriminatedUnion('type', [
  v.strictObject({ type: v.literal('text'), content: textSchema,
    align: v.enum(['start', 'center', 'end', 'justify']).exactOptional(), style: textStyle.exactOptional() }),
  v.strictObject({ type: v.literal('heading'), level: v.union([v.literal(1), v.literal(2), v.literal(3)]), content: textSchema }),
  v.strictObject({ type: v.literal('field'), key: dataKeySchema, display: v.enum(['value', 'labelValue']), style: textStyle.exactOptional() }),
  v.strictObject({ type: v.literal('fieldsGrid'), keys: v.array(dataKeySchema).min(1).max(maxBlockList)
    .refine(keys => new Set(keys).size === keys.length, 'Expected distinct field keys.'),
  columns: v.union([v.literal(1), v.literal(2), v.literal(3)]) }),
  v.strictObject({ type: v.literal('image'), source: imageSource, widthMm: millimeters, align: alignment.exactOptional() }),
  v.strictObject({ type: v.literal('table'), source: repeatSource, columns: v.array(tableColumn).min(1).max(maxColumns)
    .refine(columns => fillsWidth(columns.map(column => column.widthPct)), 'Table widths must total 100 percent.'),
  totals: v.array(tableTotals).max(maxColumns).exactOptional() }),
  v.strictObject({ type: v.literal('qr'), content: exprSchema, sizeMm: millimeters }),
  v.strictObject({ type: v.literal('signatureBox'), label: textSchema, fieldKey: dataKeySchema.exactOptional(), widthMm: millimeters }),
  v.strictObject({ type: v.literal('pageBreak') }),
  v.strictObject({ type: v.literal('spacer'), heightMm: millimeters }),
  v.strictObject({ type: v.literal('divider') }),
])

const extension = v.strictObject({
  type: v.custom<`${string}/${string}`>(value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,62}\/[a-z][a-z0-9-]{0,62}$/u.test(value)),
  props: v.record(v.json<unknown>()),
})

export type DesignedBlock = v.infer<typeof leaf> | v.infer<typeof extension>
  | { readonly type: 'columns'; readonly widthsPct: number[]; readonly columns: DesignedBlock[][] }
  | { readonly type: 'conditional'; readonly when: string; readonly children: DesignedBlock[] }
  | { readonly type: 'repeat'; readonly source: v.infer<typeof repeatSource>; readonly children: DesignedBlock[] }

const child = v.lazy((): v.Schema<DesignedBlock, unknown, unknown> => block)
const children = v.array(child).max(maxBlockList)
const block: v.Schema<DesignedBlock, unknown, unknown> = v.union([
  leaf, extension,
  v.discriminatedUnion('type', [
    v.strictObject({ type: v.literal('columns'), widthsPct: v.array(widthPercentage).min(1).max(maxColumns),
      columns: v.array(children).min(1).max(maxColumns) }),
    v.strictObject({ type: v.literal('conditional'), when: exprSchema, children }),
    v.strictObject({ type: v.literal('repeat'), source: repeatSource, children }),
  ]),
]).refine(value => value.type !== 'columns' || (value.columns.length === value.widthsPct.length && fillsWidth(value.widthsPct)),
  'Column widths must match the column groups and total 100 percent.')

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function withinTemplateBudget(input: unknown) {
  if (!isObject(input)) return false
  let count = 0
  const queue: { blocks: unknown[]; depth: number }[] = []
  for (const key of ['header', 'footer', 'body', 'firstPageHeader']) {
    const list = input[key]
    if (Array.isArray(list)) queue.push({ blocks: list, depth: 1 })
  }
  while (queue.length) {
    const entry = queue.pop()
    if (!entry || !entry.blocks.length) continue
    const { blocks, depth } = entry
    count += blocks.length
    if (count > maxBlocks || depth > maxDepth || blocks.length > maxBlockList) return false
    for (const value of blocks) {
      if (!isObject(value)) return false
      if (value.type === 'columns' && Array.isArray(value.columns)) {
        if (value.columns.length > maxColumns) return false
        for (const group of value.columns) if (Array.isArray(group)) queue.push({ blocks: group, depth: depth + 1 })
      } else if ((value.type === 'conditional' || value.type === 'repeat') && Array.isArray(value.children)) {
        queue.push({ blocks: value.children, depth: depth + 1 })
      }
    }
  }
  return true
}

const templateShape = v.strictObject({
  paper: printSettingsSchema.shape.paper,
  orientation: printSettingsSchema.shape.orientation,
  marginsMm: printSettingsSchema.shape.marginsMm,
  styles: v.strictObject({ fontFamily: v.enum(['sans', 'serif', 'mono']), baseSizePt: pointSize,
    textColor: color, accentColor: color, lineHeight: v.number().finite().min(0.8).max(3) }),
  header: children,
  footer: children,
  body: children,
  firstPageHeader: children.exactOptional(),
})

export type DesignedTemplate = v.infer<typeof templateShape>

export const designedTemplateSchema: v.Schema<DesignedTemplate, unknown, unknown> = v.unknown()
  .refine(withinTemplateBudget, 'Expected at most 400 blocks and eight levels of nesting.')
  .pipe(templateShape)
