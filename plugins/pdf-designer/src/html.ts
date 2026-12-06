import { parseInterpolation, resolveText } from '@wrongform/plugin-sdk'
import type { EvaluationScope, ExprValue, FieldPrintValue, PdfRenderInput, Text } from '@wrongform/plugin-sdk'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import type { ExpandedPrintBlock } from './evaluate.js'
import type { DesignedBlock, DesignedTemplate } from './model.js'

type PrintEvaluator = ReturnType<typeof createDesignedTemplateEvaluator>
type PrintStyle = NonNullable<Extract<DesignedBlock, { type: 'text' }>['style']>
type TableBlock = Extract<DesignedBlock, { type: 'table' }>

interface PrintedField {
  readonly label: string
  readonly value: FieldPrintValue
}

interface DesignedBodyInput {
  readonly evaluator: PrintEvaluator
  readonly locale: string
  readonly defaultLocale: string
  readonly direction: 'ltr' | 'rtl'
  readonly readField: (key: string, scope: EvaluationScope) => PrintedField | undefined
}

const fontFamily = {
  sans: '"Noto Sans", sans-serif',
  serif: '"Noto Serif", serif',
  mono: '"Noto Sans Mono", monospace',
}

const layout = `
  * { box-sizing: border-box }
  body { margin: 0; overflow-wrap: anywhere }
  main > * { margin-block: 0 3mm }
  p, dd { white-space: pre-wrap }
  p, dl, dd, ul { margin-block-start: 0; margin-inline: 0 }
  h1, h2, h3 { margin-block: 0 2mm; line-height: 1.15; break-after: avoid }
  h1 { font-size: 1.9em } h2 { font-size: 1.45em } h3 { font-size: 1.2em }
  .columns { display: grid; align-items: start; gap: 2mm }
  .columns > * { min-inline-size: 0 }
  .fields { display: grid; gap: 2mm; grid-auto-rows: auto; margin-block-end: 3mm }
  .field { margin: 0; break-inside: avoid }
  .fields > .field { padding: 2mm; border: .2mm solid #cad3df; border-radius: 1mm }
  dt, thead th { color: var(--accent); font-weight: 700 }
  dd { margin-block-end: 0 }
  table { inline-size: 100%; table-layout: fixed; border-collapse: collapse }
  thead { display: table-header-group }
  tr { break-inside: avoid }
  th, td { padding: 1.5mm; border: .2mm solid #cad3df; text-align: start; vertical-align: top }
  thead th { background: #edf2f7 }
  table + dl { margin-block-start: 2mm }
  hr { border: 0; border-block-start: .2mm solid #cad3df }
  .page-break { break-after: page; margin: 0 }
`

const htmlEscapes: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value: string) => value.replace(/[&<>"']/gu, character => htmlEscapes[character] ?? character)

function expressionText(value: ExprValue) {
  if (value === null) return ''
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

function textStyle(style?: PrintStyle, align?: string) {
  const declarations = [
    align && `text-align:${align}`,
    style?.bold && 'font-weight:700',
    style?.italic && 'font-style:italic',
    style?.sizePt && `font-size:${style.sizePt}pt`,
    style?.color && `color:${style.color}`,
  ].filter(Boolean).join(';')
  return declarations ? ` style="${escape(declarations)}"` : ''
}

function fieldValue(value: FieldPrintValue): string {
  if (typeof value === 'string') return escape(value)
  if ('items' in value) {
    return `<ul>${value.items.map(item => `<li>${item.checked ? '☑' : '☐'} ${escape(item.label)}</li>`).join('')}</ul>`
  }
  return `<table><tbody>${value.rows.map(row => `<tr><th scope="row">${escape(row.label)}</th><td>${row.values.map(escape).join('<br>')}</td></tr>`).join('')}</tbody></table>`
}

function fieldMarkup(field: PrintedField | undefined, display: 'value' | 'labelValue', style?: PrintStyle) {
  if (!field) return ''
  const content = fieldValue(field.value)
  if (display === 'value') return `<div class="field"${textStyle(style)}>${content}</div>`
  return `<dl class="field"${textStyle(style)}><dt>${escape(field.label)}</dt><dd>${content}</dd></dl>`
}

function tableMarkup(block: TableBlock, scope: EvaluationScope, evaluator: PrintEvaluator, label: (text: Text) => string) {
  const widths = block.columns.map(column => `<col style="width:${column.widthPct}%">`).join('')
  const headings = block.columns.map(column => `<th scope="col"${textStyle(undefined, column.align)}>${label(column.header)}</th>`).join('')
  const rows = Array.from(evaluator.repeatScopes(block.source.repeatKey, scope), row => {
    const cells = block.columns.map(column =>
      `<td${textStyle(undefined, column.align)}>${escape(expressionText(evaluator.evaluate(column.value, row)))}</td>`)
    return `<tr>${cells.join('')}</tr>`
  }).join('')
  const totals = block.totals?.map(total =>
    `<dt>${label(total.label)}</dt><dd>${escape(expressionText(evaluator.evaluate(total.value, scope)))}</dd>`).join('')
  return `<table><colgroup>${widths}</colgroup><thead><tr>${headings}</tr></thead><tbody>${rows}</tbody></table>${totals ? `<dl>${totals}</dl>` : ''}`
}

export function renderDesignedBody(template: DesignedTemplate, input: DesignedBodyInput): PdfRenderInput {
  const { evaluator, locale, defaultLocale, direction, readField } = input
  const label = (value: Text) => escape(resolveText(value, locale, defaultLocale))

  function markup(blocks: readonly ExpandedPrintBlock[]): string {
    return blocks.map(entry => {
      if (entry.kind === 'columns') {
        const widths = entry.widthsPct.map(width => `minmax(0,${width}fr)`).join(' ')
        return `<div class="columns" style="grid-template-columns:${widths}">${entry.columns.map(column => `<div>${markup(column)}</div>`).join('')}</div>`
      }
      const { block, scope } = entry
      switch (block.type) {
        case 'text': {
          const content = parseInterpolation(resolveText(block.content, locale, defaultLocale))
            .map(part => part.kind === 'text' ? part.value : expressionText(evaluator.evaluate(part.source, scope))).join('')
          return `<p${textStyle(block.style, block.align)}>${escape(content)}</p>`
        }
        case 'heading':
          return `<h${block.level}>${label(block.content)}</h${block.level}>`
        case 'field':
          return fieldMarkup(readField(block.key, scope), block.display, block.style)
        case 'fieldsGrid': {
          const fields = block.keys.map(key => fieldMarkup(readField(key, scope), 'labelValue')).join('')
          return fields ? `<div class="fields" style="grid-template-columns:repeat(${block.columns},minmax(0,1fr))">${fields}</div>` : ''
        }
        case 'table':
          return tableMarkup(block, scope, evaluator, label)
        case 'pageBreak':
          return '<div class="page-break"></div>'
        case 'spacer':
          return `<div aria-hidden="true" style="height:${block.heightMm}mm"></div>`
        case 'divider':
          return '<hr>'
        default:
          throw new TypeError('Print block requires a media or extension renderer')
      }
    }).join('')
  }

  const { styles, paper, orientation, marginsMm } = template
  const body = markup(evaluator.expand(template).body)
  const typography = `body { --accent: ${styles.accentColor}; color: ${styles.textColor}; font: ${styles.baseSizePt}pt/${styles.lineHeight} ${fontFamily[styles.fontFamily]} }`
  return { html: `<!doctype html><html lang="${escape(locale)}" dir="${direction}"><head><meta charset="utf-8"><style>${layout}${typography}</style></head><body><main>${body}</main></body></html>`,
    assets: {}, paper, orientation, marginsMm }
}
