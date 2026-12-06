import { standardFunctions } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import { renderDesignedBody } from './html.js'
import { designedTemplateSchema } from './model.js'

const base = {
  paper: 'A5', orientation: 'landscape', marginsMm: { top: 15, right: 12, bottom: 17, left: 10 },
  styles: { fontFamily: 'serif', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
  header: [], footer: [],
}
const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))

test('escapes localized content and field values and omits unavailable fields', () => {
  const values = { name: '<img src=x>' }
  const input = {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'tr', functions }),
    locale: 'tr', defaultLocale: 'en', direction: 'ltr' as const,
    readField: (key: string) => key === 'name' ? { label: 'Ad & soyad', value: '<Deniz>' } : undefined,
  }
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'heading', level: 2, content: { en: '<Account>', tr: 'Başvuru' } },
    { type: 'text', content: { en: 'Hello', tr: 'Merhaba {{name}}' }, align: 'center', style: { bold: true, sizePt: 12 } },
    { type: 'columns', widthsPct: [40, 60], columns: [
      [{ type: 'fieldsGrid', keys: ['name', 'private'], columns: 2 }],
      [{ type: 'field', key: 'name', display: 'value' }, { type: 'field', key: 'private', display: 'labelValue' }],
    ] },
    { type: 'spacer', heightMm: 4 }, { type: 'divider' }, { type: 'pageBreak' },
  ] })
  const result = renderDesignedBody(template, input)
  expect(result).toMatchObject({ paper: 'A5', orientation: 'landscape', marginsMm: base.marginsMm, assets: {} })
  expect(result.html).toContain('<html lang="tr" dir="ltr">')
  expect(result.html).toContain('<h2>Başvuru</h2>')
  expect(result.html).toContain('<p style="text-align:center;font-weight:700;font-size:12pt">Merhaba &lt;img src=x&gt;</p>')
  expect(result.html).toContain('<dt>Ad &amp; soyad</dt><dd>&lt;Deniz&gt;</dd>')
  expect(result.html).toContain('<div class="field">&lt;Deniz&gt;</div>')
  expect(result.html).toContain('grid-template-columns:minmax(0,40fr) minmax(0,60fr)')
  expect(result.html).toContain('style="height:4mm"')
  expect(result.html).toContain('<hr><div class="page-break"></div>')
  expect(result.html).not.toContain('private')
  expect(result.html).not.toContain('<img')
})

test('renders repeat tables with scoped values and root totals in row order', () => {
  const rows = [{ description: 'Kâğıt', quantity: 3 }, { description: 'Kalem', quantity: 5 }]
  const values = { rows, total: 8 }
  const input = {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'ar', functions }),
    locale: 'ar', defaultLocale: 'en', direction: 'rtl' as const, readField: () => undefined,
  }
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'table', source: { repeatKey: 'rows' }, columns: [
      { header: { en: 'Item' }, value: '$item.description', widthPct: 70 },
      { header: { en: 'Quantity' }, value: '$item.quantity', widthPct: 30, align: 'end' },
    ], totals: [{ label: { en: 'Total' }, value: 'total' }] },
  ] })
  const { html } = renderDesignedBody(template, input)
  expect(html).toContain('<html lang="ar" dir="rtl">')
  expect(html).toContain('<col style="width:70%"><col style="width:30%">')
  expect(html).toContain('<thead><tr><th scope="col">Item</th><th scope="col" style="text-align:end">Quantity</th></tr></thead>')
  expect(html).toContain('<tr><td>Kâğıt</td><td style="text-align:end">3</td></tr><tr><td>Kalem</td><td style="text-align:end">5</td></tr>')
  expect(html).toContain('<dt>Total</dt><dd>8</dd>')
})
