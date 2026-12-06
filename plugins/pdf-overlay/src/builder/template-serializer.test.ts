import type { PdfOverlayDraft } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { deserializeOverlayTemplate, serializeOverlayTemplate } from './template-serializer.js'

const draft: PdfOverlayDraft = {
  baseFileId: 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0',
  pages: [{ index: 0, widthPt: 595, heightPt: 842 }],
  placements: [{
    id: 'notice', page: 0, rect: { xPt: 25, yPt: 140, widthPt: 110, heightPt: 19 },
    binding: { kind: 'field', key: 'name', format: 'upper' }, style: { align: 'center', fit: 'clip', boxes: { kind: 'count', count: 11 } },
  }],
  font: { family: 'sans', sizePt: 12, color: '#222222' },
  mappings: new Map([['ApplicantName', { kind: 'field', key: 'name' }]]),
}

test('builds the verified source definition with positional and AcroForm bindings', () => {
  expect(serializeOverlayTemplate(draft)).toMatchObject({
    baseFileId: draft.baseFileId, pages: draft.pages, font: draft.font,
    placements: [{ charSpacingPt: 10, align: 'center', fit: 'clip', binding: { kind: 'field', key: 'name', format: 'upper' } }],
    acroForm: { mapping: { ApplicantName: { kind: 'field', key: 'name' } } },
  })
})

test('rejects a box without content and a fixed pitch that exceeds the available width', () => {
  const frame = draft.placements[0] ?? expect.unreachable('Expected the placement')
  expect(serializeOverlayTemplate({ ...draft, placements: [{ id: frame.id, page: frame.page, rect: frame.rect }] })).toBeUndefined()
  expect(serializeOverlayTemplate({ ...draft, placements: [{ ...frame, style: { align: 'left', fit: 'shrink',
    boxes: { kind: 'pitch', pitchPt: frame.rect.widthPt + 1 },
  } }] })).toBeUndefined()
})


test('reopens the original source, canonical character pitch and AcroForm mappings', () => {
  const definition = serializeOverlayTemplate(draft)
  const restored = deserializeOverlayTemplate(definition)
  expect(restored).toMatchObject({ baseFileId: draft.baseFileId, pages: draft.pages, font: draft.font,
    placements: [{ style: { align: 'center', fit: 'clip', boxes: { kind: 'pitch', pitchPt: 10 } } }],
    mappings: draft.mappings,
  })
  expect(restored && serializeOverlayTemplate(restored)).toEqual(definition)
  expect(deserializeOverlayTemplate({ ...definition, baseFileId: 'invalid' })).toBeUndefined()
  expect(deserializeOverlayTemplate({ ...definition, acroForm: { mapping: { ApplicantName: { kind: 'image', key: 'name' } } } })).toBeUndefined()
})
