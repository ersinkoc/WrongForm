import { parseInterpolation, resolveText } from '@wrongform/plugin-sdk'
import type { EvaluationScope, ExprValue, FieldPrintValue, PdfRenderInput, Text } from '@wrongform/plugin-sdk'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import type { ExpandedPrintBlock } from './evaluate.js'
import { createMediaMarkup } from './media.js'
import type { DesignedPrintMedia } from './media.js'
import type { DesignedBlock, DesignedTemplate } from './model.js'

type PrintEvaluator = ReturnType<typeof createDesignedTemplateEvaluator>
type PrintStyle = NonNullable<Extract<DesignedBlock, { type: 'text' }>['style']>
type TableBlock = Extract<DesignedBlock, { type: 'table' }>

interface PrintedField {
  readonly label: string
  readonly value: FieldPrintValue
}

interface DesignedHtmlInput {
  readonly evaluator: PrintEvaluator
  readonly locale: string
  readonly defaultLocale: string
  readonly direction: 'ltr' | 'rtl'
  readonly media?: DesignedPrintMedia
  readonly renderElement?: (name: string, props: Record<string, unknown>, scope: EvaluationScope) => string | Promise<string>
  readonly readField: (key: string, scope: EvaluationScope) => PrintedField | undefined
}

const fontFamily = {
  sans: '"Noto Sans", "Noto Sans Arabic", "Noto Sans Hebrew", sans-serif',
  serif: '"Noto Serif", "Noto Naskh Arabic", "Noto Serif Hebrew", serif',
  mono: '"Noto Sans Mono", "Noto Sans Arabic", "Noto Sans Hebrew", monospace',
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
  figure { margin-inline: 0; break-inside: avoid }
  .image { display: flex }
  .image[data-align="center"] { justify-content: center }
  .image[data-align="end"] { justify-content: end }
  img, .print-qr { display: block; max-inline-size: 100%; block-size: auto }
  .signature { max-inline-size: 100% }
  .signature-line { display: flex; align-items: end; min-block-size: 14mm; border-block-end: .2mm solid currentColor }
  .signature-line img { max-block-size: 30mm; object-fit: contain; object-position: bottom }
  .signature figcaption { margin-block-start: 1mm }
  .page-break { break-after: page; margin: 0 }
`

const bandLimit = 250_000
const bodyLimit = 2_000_000

async function collectHtml(fragments: AsyncIterable<string>, start: string, end: string, maximum: number) {
  const parts: string[] = [start]
  let remaining = maximum - start.length - end.length
  for await (const fragment of fragments) {
    remaining -= fragment.length
    if (remaining < 0) throw new RangeError('Print HTML exceeds the renderer limit')
    parts.push(fragment)
  }
  parts.push(end)
  return parts.join('')
}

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

function* tableMarkup(block: TableBlock, scope: EvaluationScope, evaluator: PrintEvaluator, label: (text: Text) => string) {
  const widths = block.columns.map(column => `<col style="width:${column.widthPct}%">`).join('')
  const headings = block.columns.map(column => `<th scope="col"${textStyle(undefined, column.align)}>${label(column.header)}</th>`).join('')
  yield `<table><colgroup>${widths}</colgroup><thead><tr>${headings}</tr></thead><tbody>`
  for (const row of evaluator.repeatScopes(block.source.repeatKey, scope)) {
    const cells = block.columns.map(column =>
      `<td${textStyle(undefined, column.align)}>${escape(expressionText(evaluator.evaluate(column.value, row)))}</td>`)
    yield `<tr>${cells.join('')}</tr>`
  }
  yield '</tbody></table>'
  if (block.totals?.length) {
    yield '<dl>'
    for (const total of block.totals) {
      yield `<dt>${label(total.label)}</dt><dd>${escape(expressionText(evaluator.evaluate(total.value, scope)))}</dd>`
    }
    yield '</dl>'
  }
}

export async function renderDesignedBody(template: DesignedTemplate, input: DesignedHtmlInput): Promise<PdfRenderInput> {
  const { evaluator, locale, defaultLocale, direction, readField } = input
  const bodyMedia = createMediaMarkup(input.media, escape)
  const bandMedia = createMediaMarkup(input.media, escape, true)
  const label = (value: Text) => escape(resolveText(value, locale, defaultLocale))

  async function* markup(blocks: readonly ExpandedPrintBlock[], band = false): AsyncIterableIterator<string> {
    const media = band ? bandMedia : bodyMedia
    for (const entry of blocks) {
      if (entry.kind === 'columns') {
        const widths = entry.widthsPct.map(width => `minmax(0,${width}fr)`).join(' ')
        yield `<div class="columns" style="grid-template-columns:${widths}">`
        for (const column of entry.columns) {
          yield '<div>'
          yield* markup(column, band)
          yield '</div>'
        }
        yield '</div>'
        continue
      }
      const { block, scope } = entry
      switch (block.type) {
        case 'text': {
          yield `<p${textStyle(block.style, block.align)}>`
          const parts = parseInterpolation(resolveText(block.content, locale, defaultLocale))
          for (let index = 0; index < parts.length; index++) {
            const part = parts[index]
            if (!part) break
            if (part.kind === 'text') {
              yield escape(part.value)
              continue
            }
            if (band && part.source === '$page') {
              const separator = parts[index + 1]
              const total = parts[index + 2]
              if (separator?.kind === 'text' && /^\s*\/\s*$/u.test(separator.value) && total?.kind === 'expression' && total.source === '$pages') {
                yield `<bdi dir="ltr"><span class="pageNumber"></span>${escape(separator.value)}<span class="totalPages"></span></bdi>`
                index += 2
              } else yield '<span class="pageNumber"></span>'
            } else if (band && part.source === '$pages') yield '<span class="totalPages"></span>'
            else yield escape(expressionText(evaluator.evaluate(part.source, scope)))
          }
          yield '</p>'
          break
        }
        case 'heading':
          yield `<h${block.level}>${label(block.content)}</h${block.level}>`
          break
        case 'field':
          yield fieldMarkup(readField(block.key, scope), block.display, block.style)
          break
        case 'fieldsGrid': {
          const fields = block.keys.map(key => fieldMarkup(readField(key, scope), 'labelValue')).join('')
          if (fields) yield `<div class="fields" style="grid-template-columns:repeat(${block.columns},minmax(0,1fr))">${fields}</div>`
          break
        }
        case 'table':
          yield* tableMarkup(block, scope, evaluator, label)
          break
        case 'image':
          yield media.image(block, scope)
          break
        case 'signatureBox':
          yield media.signature(block, scope, label(block.label))
          break
        case 'qr':
          yield media.qr(block, expression => evaluator.evaluate(expression, scope))
          break
        case 'pageBreak':
          yield '<div class="page-break"></div>'
          break
        case 'spacer':
          yield `<div aria-hidden="true" style="height:${block.heightMm}mm"></div>`
          break
        case 'divider':
          yield '<hr>'
          break
        default: {
          if (!input.renderElement) throw new TypeError('The PDF element renderer is unavailable')
          const fragment = await input.renderElement(block.type, block.props, scope)
          if (fragment.length > bandLimit) throw new RangeError('The PDF element exceeds the renderer limit')
          if (fragment) yield `<div class="print-element">${fragment}</div>`
        }
      }
    }
  }

  const { styles, paper, orientation, marginsMm } = template
  const typeStyle = `--accent: ${styles.accentColor}; color: ${styles.textColor}; font: ${styles.baseSizePt}pt/${styles.lineHeight} ${fontFamily[styles.fontFamily]}`
  const expanded = evaluator.expand(template)
  const { left, right } = marginsMm
  const physical = { ...marginsMm,
    top: expanded.header.length || expanded.firstPageHeader?.length ? Math.max(marginsMm.top, 18) : marginsMm.top,
    bottom: expanded.footer.length ? Math.max(marginsMm.bottom, 18) : marginsMm.bottom,
  }
  const header = `lang="${escape(locale)}" dir="${direction}"`
  const start = `<!doctype html><html ${header}><head><meta charset="utf-8"><style>${layout}body { ${typeStyle} }</style></head><body><main>`
  const html = await collectHtml(markup(expanded.body), start, '</main></body></html>', bodyLimit)

  async function band(blocks: readonly ExpandedPrintBlock[], marginMm: number): Promise<string> {
    if (!blocks.length) return ''
    const inlineStart = direction === 'rtl' ? right : left
    const inlineEnd = direction === 'rtl' ? left : right
    const style = `${typeStyle}; inline-size:100%; overflow:hidden; max-block-size:${marginMm - 10}mm; padding-inline:${inlineStart}mm ${inlineEnd}mm`
    return collectHtml(markup(blocks, true), `<style>${layout}</style><section ${header} style="${escape(style)}">`, '</section>', bandLimit)
  }

  return { html, assets: input.media?.assets ?? {}, paper, orientation, marginsMm: physical,
    ...(expanded.header.length && { headerHtml: await band(expanded.header, physical.top) }),
    ...(expanded.footer.length && { footerHtml: await band(expanded.footer, physical.bottom) }),
    ...(expanded.firstPageHeader && { firstPageHeaderHtml: await band(expanded.firstPageHeader, physical.top) }),
  }
}
