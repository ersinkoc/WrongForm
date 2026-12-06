/// <reference types="node" />
import { standardFunctions } from '@wrongform/plugin-sdk'
import { renderPdfVisual } from '@wrongform/testing/pdf-visual'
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
  const input = renderDesignedBody(template, {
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
