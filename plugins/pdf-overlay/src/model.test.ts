import { expect, test } from 'vitest'
import { overlayTemplateSchema } from './model.js'

const placement = { id: 'tc', page: 0, rect: { xPt: 12, yPt: 24, widthPt: 92, heightPt: 14 },
  align: 'left', fit: 'clip', charSpacingPt: 8, binding: { kind: 'field', key: 'tckn', format: 'digits' } }
const source = { baseFileId: 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0', pages: [{ index: 0, widthPt: 595, heightPt: 842 }],
  placements: [placement], font: { family: 'sans', sizePt: 11, color: '#183345' }, acroForm: { mapping: { 'Applicant.FullName': { kind: 'field', key: 'full_name' } } } }

test('validates an overlay with ordinary and AcroForm placements', () => {
  expect(overlayTemplateSchema.parse(source)).toEqual(source)
})

test('rejects overflow, unknown pages, duplicate placement IDs and invalid box dimensions', () => {
  const invalid = [
    { ...source, baseFileId: '' },
    { ...source, placements: [{ ...placement, binding: { kind: 'expr', expr: '(' } }] },
    { ...source, pages: [{ index: 1, widthPt: 595, heightPt: 842 }] },
    { ...source, placements: [{ ...placement, page: 1 }] },
    { ...source, placements: [placement, placement] },
    { ...source, placements: [{ ...placement, rect: { ...placement.rect, xPt: 550 } }] },
    { ...source, placements: [{ ...placement, rect: { ...placement.rect, heightPt: 0 } }] },
  ]
  expect(invalid.every(template => !overlayTemplateSchema.safeParse(template).success)).toBe(true)
})
