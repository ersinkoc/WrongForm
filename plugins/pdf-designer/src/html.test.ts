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

test('escapes localized content and field values and omits unavailable fields', async () => {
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
  const result = await renderDesignedBody(template, input)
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

test('prints response placeholders and replacement markers as ordinary text', async () => {
  const values = { note: '{{ total }} $&', total: 14.5 }
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'text', content: { en: '{{ replace("Note", "Note", note) }}' } },
    { type: 'text', content: { en: 'Amount: {{ formatNumber(total, 2) }}' } },
    { type: 'text', content: { en: 'Precision: {{ formatNumber(total, 21) }}' } },
  ] })
  const { html } = await renderDesignedBody(template, {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'en', functions }),
    locale: 'en', defaultLocale: 'en', direction: 'ltr', readField: () => undefined,
  })
  expect(html).toContain('<p>{{ total }} $&amp;</p>')
  expect(html).toContain('<p>Amount: 14.50</p>')
  expect(html).toContain('<p>Precision: </p>')
})

test('renders repeat tables with scoped values and root totals in row order', async () => {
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
  const { html } = await renderDesignedBody(template, input)
  expect(html).toContain('<html lang="ar" dir="rtl">')
  expect(html).toContain('<col style="width:70%"><col style="width:30%">')
  expect(html).toContain('<thead><tr><th scope="col">Item</th><th scope="col" style="text-align:end">Quantity</th></tr></thead>')
  expect(html).toContain('<tr><td>Kâğıt</td><td style="text-align:end">3</td></tr><tr><td>Kalem</td><td style="text-align:end">5</td></tr>')
  expect(html).toContain('<dt>Total</dt><dd>8</dd>')
})

test('renders configured first, repeating and footer bands with physical counters', async () => {
  const values = { label: 'الوثيقة <42>' }
  const input = {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'ar', functions }),
    locale: 'ar', defaultLocale: 'en', direction: 'rtl' as const, readField: () => undefined,
    media: {
      assets: { 'brand/logo.png': Uint8Array.of(1) },
      readImage: () => ({ path: 'brand/logo.png', alt: 'Logo', inline: 'data:image/png;base64,AQ==' }),
      readSignature: () => undefined, encodeQr: () => undefined,
    },
  }
  const template = designedTemplateSchema.parse({ ...base,
    marginsMm: { top: 5, right: 12, bottom: 9, left: 10 },
    firstPageHeader: [{ type: 'image', source: { tenantLogo: true }, widthMm: 15 }],
    header: [{ type: 'text', content: { ar: '{{ label }} · {{ $page }}' } }],
    footer: [{ type: 'text', content: { ar: '{{ $page }} / {{ $pages }}' } }],
    body: [{ type: 'text', content: { ar: 'محتوى {{ $page }}' } }],
  })
  const output = await renderDesignedBody(template, input)
  expect(output.marginsMm).toEqual({ top: 18, right: 12, bottom: 18, left: 10 })
  expect(output.firstPageHeaderHtml).toContain('src="data:image/png;base64,AQ=="')
  expect(output.headerHtml).toContain('<section lang="ar" dir="rtl"')
  expect(output.headerHtml).toContain('padding-inline:12mm 10mm')
  expect(output.headerHtml).toContain('الوثيقة &lt;42&gt; · <span class="pageNumber"></span>')
  expect(output.footerHtml).toContain('<bdi dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></bdi>')
  expect(output.html).toContain('<p>محتوى </p>')
  expect(output.html).not.toContain('class="pageNumber"')
  expect((await renderDesignedBody({ ...template, firstPageHeader: [] }, input)).firstPageHeaderHtml).toBe('')
})

test('renders namespaced elements only in active branches and in printed row order', async () => {
  const values = { rows: [{ position: 1 }, { position: 2 }] }
  const input = {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'en', functions }),
    locale: 'en', defaultLocale: 'en', direction: 'ltr' as const, readField: () => undefined,
  }
  const template = designedTemplateSchema.parse({ ...base, body: [
    { type: 'conditional', when: 'false', children: [{ type: 'example/closed', props: {} }] },
    { type: 'repeat', source: { repeatKey: 'rows' }, children: [{ type: 'example/position', props: { shade: 'ink' } }] },
  ] })
  const seen: unknown[] = []
  const output = await renderDesignedBody(template, { ...input, async renderElement(name, props, { context }) {
    seen.push([name, props, context.item])
    return `<aside>${context.index === 0 ? 'First' : 'Second'}</aside>`
  } })
  expect(seen).toEqual([
    ['example/position', { shade: 'ink' }, { position: 1 }],
    ['example/position', { shade: 'ink' }, { position: 2 }],
  ])
  expect(output.html).toContain('<div class="print-element"><aside>First</aside></div><div class="print-element"><aside>Second</aside></div>')
  await expect(renderDesignedBody(template, input)).rejects.toThrow('The PDF element renderer is unavailable')
  await expect(renderDesignedBody(template, { ...input, renderElement: () => 'x'.repeat(250_001) }))
    .rejects.toThrow('The PDF element exceeds the renderer limit')
})
