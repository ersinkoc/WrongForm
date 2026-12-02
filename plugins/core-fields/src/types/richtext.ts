import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import { characterLimit } from './text-value.js'
import { webAddress } from './url.js'

const marks = ['bold', 'italic', 'link', 'list'] as const
const propsSchema = v.strictObject({
  marks: v.array(v.enum(marks)).max(marks.length).refine(values => new Set(values).size === values.length, 'Select each mark once.')
    .default([...marks]),
  maxLength: characterLimit.exactOptional(),
})
const runSchema = v.strictObject({
  text: v.string().min(1),
  bold: v.literal(true).exactOptional(),
  italic: v.literal(true).exactOptional(),
  href: webAddress.exactOptional(),
})
const runsSchema = v.array(runSchema)
const paragraph = v.strictObject({ kind: v.literal('paragraph'), runs: runsSchema })
const list = v.strictObject({ kind: v.literal('list'), ordered: v.boolean(), items: v.array(runsSchema).min(1) })
type RichBlock = v.infer<typeof paragraph> | v.infer<typeof list>
const blocksSchema: v.Schema<RichBlock, unknown, unknown> = v.discriminatedUnion('kind', [paragraph, list])
export const richDocSchema: v.Schema<{ blocks: RichBlock[] }, unknown, unknown> = v.strictObject({ blocks: v.array(blocksSchema) })
  .meta({ examples: [{ blocks: [{ kind: 'paragraph', runs: [{ text: 'Example text' }] }] }] })

export type RichTextProps = v.infer<typeof propsSchema>
export type RichRun = v.infer<typeof runSchema>
export type RichDoc = v.infer<typeof richDocSchema>

function runText(runs: readonly RichRun[]): string {
  return runs.map(run => run.text).join('')
}

export function richTextContent(value: RichDoc): string {
  return value.blocks.flatMap(block => block.kind === 'paragraph' ? [runText(block.runs)] : block.items.map(runText)).join('\n')
}

function hasDisallowedMarks(value: RichDoc, allowed: ReadonlySet<RichTextProps['marks'][number]>): boolean {
  function unsupported(runs: readonly RichRun[]) {
    return runs.some(run => run.bold && !allowed.has('bold') || run.italic && !allowed.has('italic') || run.href && !allowed.has('link'))
  }
  return value.blocks.some(block => block.kind === 'paragraph' ? unsupported(block.runs) : !allowed.has('list') || block.items.some(unsupported))
}

export const richTextField = defineFieldType<RichTextProps, RichDoc>({
  name: 'richtext', version: 1, kind: 'field', category: 'basic', icon: 'text',
  label: { en: 'Rich text', tr: 'Biçimli metin' }, propsSchema, defaultProps: { marks: [...marks] },
  exprType: 'record', valueSchema: () => richDocSchema,
  isEmpty: value => {
    if (value == null) return true
    const document = richDocSchema.safeParse(value).data
    return document !== undefined && !richTextContent(document).trim()
  },
  validate(value, { marks, maxLength }) {
    if (hasDisallowedMarks(value, new Set(marks))) return [{
      code: 'core-fields.rich_text_marks', message: { en: 'Use only the available formatting.', tr: 'Yalnız kullanılabilir biçimleri kullan.' },
    }]
    if (maxLength !== undefined && richTextContent(value).length > maxLength) return [{
      code: 'core-fields.rich_text_length', message: { en: `Use at most ${maxLength} characters.`, tr: `En fazla ${maxLength} karakter kullan.` },
    }]
    return []
  },
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } }],
    cells: value => [value ? richTextContent(value) : null],
  },
  ai: { description: 'Document with paragraphs, lists, and limited inline formatting.', propsHint: 'Set marks to the available formats and maxLength to a text limit.' },
})
