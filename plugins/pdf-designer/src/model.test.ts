import { expect, test } from 'vitest'
import { designedTemplateSchema } from './model.js'

const text = { en: 'Application {{ $submission.number }}', tr: 'Başvuru {{ $submission.number }}' }
const label = { en: 'Signature' }
const fixture = {
  paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 18, right: 15, bottom: 20, left: 15 },
  styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
  header: [{ type: 'text', content: text, style: { bold: true } }],
  footer: [{ type: 'qr', content: 'verify', sizeMm: 25 }],
  body: [{ type: 'heading', level: 2, content: text },
    { type: 'field', key: 'name', display: 'labelValue' },
    { type: 'fieldsGrid', keys: ['name', 'address'], columns: 2 },
    { type: 'image', source: { tenantLogo: true }, widthMm: 30, align: 'start' },
    { type: 'table', source: { repeatKey: 'lines' }, columns: [
      { header: { en: 'Name' }, value: '$item.name', widthPct: 60 },
      { header: { en: 'Amount' }, value: '$item.amount', widthPct: 40 },
    ], totals: [{ label: { en: 'Total' }, value: 'sum(lines.amount)' }] },
    { type: 'columns', widthsPct: [50, 50], columns: [[{ type: 'divider' }], [{ type: 'spacer', heightMm: 12 }]] },
    { type: 'conditional', when: 'amount > 0', children: [{ type: 'repeat', source: { repeatKey: 'lines' },
      children: [{ type: 'text', content: { en: '{{ $item.name }}' } }] }] },
    { type: 'signatureBox', label, fieldKey: 'signature', widthMm: 75 },
    { type: 'pageBreak' }, { type: 'example/watermark', props: { weight: 20, labels: ['Sample'] } }],
  firstPageHeader: [{ type: 'image', source: { fieldKey: 'photo' }, widthMm: 35 }],
}

test('accepts all designed template blocks and preserves localized expressions', () => {
  expect(designedTemplateSchema.parse(fixture)).toEqual(fixture)
})

test('rejects invalid styling, media source combinations, column geometry and unknown properties', () => {
  const block = (value: object) => ({ ...fixture, body: [value] })
  for (const invalid of [
    { ...fixture, paper: 'Banner' },
    { ...fixture, styles: { ...fixture.styles, textColor: 'url(https://example.test/)' } },
    block({ type: 'image', source: { tenantLogo: true, fieldKey: 'private' }, widthMm: 30 }),
    block({ type: 'columns', widthsPct: [40, 50], columns: [[], []] }),
    block({ type: 'columns', widthsPct: [100], columns: [[], []] }),
    block({ type: 'table', source: { repeatKey: 'lines' }, columns: [{ header: label, value: '1', widthPct: 85 }] }),
    block({ type: 'spacer', heightMm: -10 }),
    block({ type: 'pageBreak', expression: 'arbitrary()' }),
    block({ type: 'unregistered', props: {} }),
  ]) expect(designedTemplateSchema.safeParse(invalid).success).toBe(false)
})

test('bounds nested and aggregate blocks', () => {
  const chain = (levels: number): object => levels <= 1 ? { type: 'divider' }
    : { type: 'conditional', when: 'true', children: [chain(levels - 1)] }
  expect(designedTemplateSchema.safeParse({ ...fixture, header: [], footer: [], body: [chain(8)] }).success).toBe(true)
  expect(designedTemplateSchema.safeParse({ ...fixture, header: [], footer: [], body: [chain(9)] }).success).toBe(false)
  const list = Array.from({ length: 100 }, () => ({ type: 'divider' }))
  const large = { ...fixture, header: list, footer: list, firstPageHeader: list, body: list }
  expect(designedTemplateSchema.safeParse(large).success).toBe(true)
  expect(designedTemplateSchema.safeParse({ ...large, body: [...list.slice(1), { type: 'conditional', when: 'true',
    children: [{ type: 'divider' }] }] }).success).toBe(false)
})
