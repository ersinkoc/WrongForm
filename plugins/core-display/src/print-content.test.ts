import { expect, test } from 'vitest'
import { printCallout, printDivider, printHeading, printImage, printParagraph } from './print-content.js'

test('preserves written emphasis and line breaks and omits answer interpolation and link destinations', () => {
  const text = { tr: '**Teslim**: {{ private_note }}\n[Rehber](https://example.test/guide) ve *not* <a>' }
  expect(printParagraph({ text }, 'tr', 'en')).toEqual({ kind: 'paragraph', parts: [
    { kind: 'strong', text: 'Teslim' }, { kind: 'text', text: ': \n' }, { kind: 'text', text: 'Rehber' },
    { kind: 'text', text: ' ve ' }, { kind: 'emphasis', text: 'not' }, { kind: 'text', text: ' <a>' },
  ] })
  expect(printParagraph({ text: { tr: '{{ private_note }}' } }, 'tr', 'en')).toBeUndefined()
})

test('keeps the selected heading level, language fallback, and note tone', () => {
  expect(printHeading({ level: 4, text: { en: 'Checklist' } }, 'tr', 'en')).toEqual({ kind: 'heading', level: 4, text: 'Checklist' })
  expect(printCallout({ tone: 'warning', text: { tr: 'İmzayı kontrol edin.' } }, 'tr', 'en')).toEqual({ kind: 'callout', tone: 'warning', text: 'İmzayı kontrol edin.' })
  expect(printDivider()).toEqual({ kind: 'divider' })
})

test('describes a published image with the selected alignment and translated alternative', () => {
  const fileId = 'fil_' + '1'.repeat(26)
  expect(printImage({ fileId, alt: { en: 'Office layout', tr: 'Ofis düzeni' }, align: 'end' }, 'tr', 'en'))
    .toEqual({ kind: 'image', fileId, alt: 'Ofis düzeni', align: 'end' })
  expect(printImage({ alt: { en: 'Office layout' }, align: 'center' }, 'tr', 'en')).toBeUndefined()
})
