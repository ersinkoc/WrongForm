/// <reference types="node" />
import { standardFunctions } from '@wrongform/plugin-sdk'
import { renderPdfVisual } from '@wrongform/testing/pdf-visual'
import { createQrMatrix } from '@wrongform/ui'
import { expect, test } from 'vitest'
import { createDesignedTemplateEvaluator } from './evaluate.js'
import { renderDesignedBody } from './html.js'
import { designedTemplateSchema } from './model.js'

const artifact = new URL('../../../test-results/pdf-visual/designed-body/designed-body.pdf', import.meta.url)
const references = [1, 2, 3].map(page => new URL(`../test/baselines/body/${page}.png`, import.meta.url))

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('prints designed fields, columns and repeat tables in Chromium', async () => {
  const values = {
    total: 40,
    items: Array.from({ length: 40 }, (_, index) => ({ title: `Örnek malzeme ${String(index + 1).padStart(2, '0')}`, count: 1 })),
  }
  const context = { submission: { number: 42 } }
  const template = designedTemplateSchema.parse({
    paper: 'A4', orientation: 'portrait', marginsMm: { top: 16, right: 16, bottom: 16, left: 16 },
    styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
    header: [], footer: [],
    body: [
      { type: 'heading', level: 1, content: { tr: 'Malzeme teslim tutanağı' } },
      { type: 'text', content: { tr: 'Belge {{ $submission.number }} · 6 Aralık 2026' }, style: { color: '#596681' } },
      { type: 'fieldsGrid', keys: ['company', 'receiver'], columns: 2 },
      { type: 'spacer', heightMm: 2 },
      { type: 'columns', widthsPct: [70, 30], columns: [
        [{ type: 'heading', level: 2, content: { tr: 'Teslim edilen malzemeler' } }],
        [{ type: 'text', content: { tr: '40 kalem' }, align: 'end', style: { bold: true } }],
      ] },
      { type: 'divider' },
      { type: 'table', source: { repeatKey: 'items' }, columns: [
        { header: { tr: 'Malzeme adı' }, value: '$item.title', widthPct: 78 },
        { header: { tr: 'Adet' }, value: '$item.count', widthPct: 22, align: 'end' },
      ], totals: [{ label: { tr: 'Toplam adet' }, value: 'total' }] },
      { type: 'pageBreak' },
      { type: 'heading', level: 2, content: { tr: 'Teslim koşulları' } },
      { type: 'field', key: 'note', display: 'value' },
    ],
  })
  const fields = new Map([
    ['company', { label: 'Kuruluş', value: 'Örnek Atölye' }],
    ['receiver', { label: 'Teslim alan', value: 'Deniz Yılmaz' }],
    ['note', { label: 'Not', value: 'Malzemeler eksiksiz teslim alındı.' }],
  ])
  const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
  const input = await renderDesignedBody(template, {
    evaluator: createDesignedTemplateEvaluator({ values, context, locale: 'tr', functions }),
    locale: 'tr', defaultLocale: 'tr', direction: 'ltr', readField: key => fields.get(key),
  })
  const { pages: images, textPages: pages } = await renderPdfVisual(input, { artifact, references })
  expect(pages).toHaveLength(3)
  expect(pages[0]).toContain('Malzeme teslim tutanağı')
  expect(pages[0]).toContain('Malzeme adı')
  expect(pages[1]).toContain('Malzeme adı')
  expect(pages[1]).toContain('Örnek malzeme 40')
  expect(pages[1]).toContain('Toplam adet')
  expect(pages[2]).toContain('Teslim koşulları')
  expect(pages[2]).not.toContain('Malzeme adı')
  expect(images).toHaveLength(3)
  for (const page of images) {
    expect([page.width, page.height]).toEqual([994, 1405])
    expect(page.difference ?? 1, `Page ${page.page} reference. Generated pages are in ${artifact.pathname}`).toBeLessThanOrEqual(0.001)
  }
}, 55_000)


test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('prints scoped images, signed boxes and QR symbols in Chromium', async () => {
  const template = designedTemplateSchema.parse({
    paper: 'A4', orientation: 'portrait', marginsMm: { top: 16, right: 16, bottom: 16, left: 16 },
    styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
    header: [], footer: [],
    body: [
      { type: 'image', source: { tenantLogo: true }, widthMm: 39 },
      { type: 'heading', level: 1, content: { tr: 'Malzeme teslim onayı' } },
      { type: 'text', content: { tr: 'Örnek Atölye · 6 Aralık 2026' } },
      { type: 'divider' },
      { type: 'columns', widthsPct: [50, 50], columns: [
        [{ type: 'signatureBox', label: { tr: 'Teslim eden' }, fieldKey: 'signature', widthMm: 55 }],
        [{ type: 'signatureBox', label: { tr: 'Teslim alan' }, widthMm: 55 }],
      ] },
      { type: 'heading', level: 2, content: { tr: 'Belgeyi doğrula' } },
      { type: 'qr', content: 'verify', sizeMm: 25 },
      { type: 'qr', content: 'itemLabel', sizeMm: 30 },
    ],
  })
  const assets = {
    'gallery/brand.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAALQAAAA2CAIAAADh1yS2AAAAv0lEQVR4nO3SsQmAUABDwb+Qe7iuk1nYWbmAQVDBgAfpX4ob67abnW58/sBqB4fFwWFxcFgcHBYHh8Vd4Jjm5cae39Jt6MKhC4cuHLpw6MKhC4duZxcOXTh04dCFQxcOXTh0O7tw6MKhC4cuHLpw6MKh29mFQxcOXTh04dCFQxcO3c4uHLpw6MKhC4cuHLpw6HZ24dCFQxcOXTh04dCFQ7ezC4cuHLqv47A/Dw6Lg8Pi4LA4OCwODouDw+LgsLgDHD82pnFqeFUAAAAASUVORK5CYII=', 'base64'),
    'gallery/signature.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAPAAAAAoCAIAAABPWuCHAAABYElEQVR4nO3aQZKCQBBEUa7iATyJ9z+PLoxwo0BLVWVTyX8x665p+AwiszwBI8vsXwDIRNCwQtCwQtCwQtCwQtCwQtCwQtCwQtCwQtCwog76dn+8f8RzcRHTgtaUzZVzNfODLs1aduXgJKZ9htaUrbx4PuPq1seu/4JOb2Ita8GIrPU3ZlWMwLaDQbfLTnDlbExJHPFzXNH6HUWDbteE0z2BJ+xvBz9Dk93h9RttYWNc0Yi40EOhwTkz2IJmxNqU3BFxOd9ykN0ZRngcpaDMr+0mHtBG54wtlCr5HppzFhmRtb5gxAnLrn2xUr1Psous3+soDVK8KRTskOwiI0rXz1p8kPTVt2B71UfTNbu6EVlrDvL8f2jB0Zx1Q2hXdtZSgzyDVqr+a2RwT1Ai6ByCAqqDE1w5AgTdjKCz1lkTdFcGT9gVCBo7CBqYhqBhhaBhhaBhhaBhhaBhhaBhhaBh5QWbNXaP7OS/NwAAAABJRU5ErkJggg==', 'base64'),
  }
  const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
  const input = await renderDesignedBody(template, {
    evaluator: createDesignedTemplateEvaluator({ values: { itemLabel: 'WF-ASSET-0042' }, context: {}, locale: 'tr', functions }),
    locale: 'tr', defaultLocale: 'tr', direction: 'ltr', readField: () => undefined,
    media: {
      assets, encodeQr: createQrMatrix, verificationUrl: 'http://127.0.0.1:4197/v/1ABCDEFGHJ',
      readImage: () => ({ path: 'gallery/brand.png', alt: 'Örnek Atölye' }),
      readSignature: key => key === 'signature' ? ({ path: 'gallery/signature.png', alt: 'İmza' }) : undefined,
    },
  })
  const artifact = new URL('../../../test-results/pdf-visual/designed-media/designed-media.pdf', import.meta.url)
  const references = [new URL('../test/baselines/media/1.png', import.meta.url)]
  const { pages, textPages } = await renderPdfVisual(input, { artifact, references })
  expect(pages).toHaveLength(1)
  expect(pages[0]?.difference ?? 1).toBeLessThanOrEqual(0.001)
  expect(textPages[0]).toContain('Teslim eden')
  expect(textPages[0]).toContain('Teslim alan')
  expect(textPages[0]).toContain('Belgeyi doğrula')
}, 55_000)


test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('prints separate right-to-left bands and logical page totals', async () => {
  const template = designedTemplateSchema.parse({
    paper: 'A4', orientation: 'portrait', marginsMm: { top: 36, right: 12, bottom: 18, left: 18 },
    styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
    firstPageHeader: [
      { type: 'image', source: { tenantLogo: true }, widthMm: 31 },
      { type: 'text', content: { ar: 'صفحة الغلاف {{ $page }} / {{ $pages }}' } },
    ],
    header: [{ type: 'text', content: { ar: 'عنوان متكرر — {{ $form.title }}' } }],
    footer: [{ type: 'text', content: { ar: 'صفحة {{ $page }} / {{ $pages }}' }, align: 'end' }],
    body: [
      { type: 'heading', level: 1, content: { ar: 'تقرير تسليم المواد' } },
      { type: 'text', content: { ar: 'نسخة تجريبية · وثيقة ٤٢' } },
      { type: 'pageBreak' },
      { type: 'heading', level: 1, content: { ar: 'شروط التسليم' } },
      { type: 'text', content: { ar: 'توقيع المستلم' } },
    ],
  })
  const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAALQAAAA2CAIAAADh1yS2AAAAv0lEQVR4nO3SsQmAUABDwb+Qe7iuk1nYWbmAQVDBgAfpX4ob67abnW58/sBqB4fFwWFxcFgcHBYHh8Vd4Jjm5cae39Jt6MKhC4cuHLpw6MKhC4duZxcOXTh04dCFQxcOXTh0O7tw6MKhC4cuHLpw6MKh29mFQxcOXTh04dCFQxcO3c4uHLpw6MKhC4cuHLpw6HZ24dCFQxcOXTh04dCFQ7ezC4cuHLqv47A/Dw6Lg8Pi4LA4OCwODouDw+LgsLgDHD82pnFqeFUAAAAASUVORK5CYII=', 'base64')
  const assets = { 'gallery/brand.png': logo }
  const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
  const input = await renderDesignedBody(template, {
    evaluator: createDesignedTemplateEvaluator({ values: {}, context: { form: { title: 'المستودع' } }, locale: 'ar', functions }),
    locale: 'ar', defaultLocale: 'ar', direction: 'rtl', readField: () => undefined,
    media: {
      assets, encodeQr: () => undefined,
      readImage: () => ({ path: 'gallery/brand.png', alt: 'Logo', inline: 'data:image/png;base64,' + logo.toString('base64') }),
      readSignature: () => undefined,
    },
  })
  const artifact = new URL('../../../test-results/pdf-visual/designed-bands/designed-bands.pdf', import.meta.url)
  const references = [1, 2].map(page => new URL(`../test/baselines/bands/${page}.png`, import.meta.url))
  const { pages, textPages } = await renderPdfVisual(input, { artifact, references })
  expect(pages).toHaveLength(2)
  for (const page of pages) expect(page.difference ?? 1).toBeLessThanOrEqual(0.001)
  expect(textPages[0]).toContain('صفحة الغ')
  expect(textPages[0]?.match(/1 \/ 2/gu)).toHaveLength(2)
  expect(textPages[0]).toContain('تقرير تسليم المواد')
  expect(textPages[1]).toContain('عنوان متكرر')
  expect(textPages[1]).toContain('2 / 2')
  expect(textPages[1]).toContain('شروط التسليم')
  expect(textPages[1]).not.toContain('صفحة الغ')
}, 55_000)

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('prints a namespaced element for each approved repeat row', async () => {
  const values = { audits: [{ ready: true }, { ready: false }, { ready: true }] }
  const template = designedTemplateSchema.parse({
    paper: 'A4', orientation: 'portrait', marginsMm: { top: 16, right: 16, bottom: 16, left: 16 },
    styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
    header: [], footer: [],
    body: [
      { type: 'heading', level: 1, content: { tr: 'Depo kontrol fişi' } },
      { type: 'text', content: { tr: 'Teslimden önce onaylanan satırlar' } },
      { type: 'repeat', source: { repeatKey: 'audits' }, children: [
        { type: 'conditional', when: '$item.ready', children: [{ type: 'example/checkmark', props: { tone: 'success' } }] },
      ] },
    ],
  })
  const functions = new Map(standardFunctions.map(definition => [definition.name, definition]))
  const input = await renderDesignedBody(template, {
    evaluator: createDesignedTemplateEvaluator({ values, context: {}, locale: 'tr', functions }),
    locale: 'tr', defaultLocale: 'tr', direction: 'ltr', readField: () => undefined,
    async renderElement(name, props, { context: { index } }) {
      if (name !== 'example/checkmark' || props.tone !== 'success' || typeof index !== 'number') throw new Error('Invalid element fixture')
      return `<aside style="border-inline-start:1mm solid #167855;background:#edf8f2;padding:3mm">Satır ${index + 1} · Kontrol edildi</aside>`
    },
  })
  const artifact = new URL('../../../test-results/pdf-visual/designed-element/designed-element.pdf', import.meta.url)
  const { pages, textPages } = await renderPdfVisual(input, { artifact, references: [new URL('../test/baselines/element/1.png', import.meta.url)] })
  expect(pages).toHaveLength(1)
  expect(pages[0]?.difference ?? 1).toBeLessThanOrEqual(0.001)
  expect(textPages[0]).toContain('Satır 1 · Kontrol edildi')
  expect(textPages[0]).toContain('Satır 3 · Kontrol edildi')
  expect(textPages[0]).not.toContain('Satır 2')
}, 55_000)
