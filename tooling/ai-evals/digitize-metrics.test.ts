import { expect, test } from 'vitest'
import { digitizeCases } from './datasets/digitize/cases.ts'
import { digitizeAccuracy, scoreDigitizeFields } from './digitize-metrics.ts'

test('covers 25 unique bilingual forms and both source formats', () => {
  expect(new Set(digitizeCases.map(item => item.id)).size).toBe(25)
  expect(new Set(digitizeCases.map(item => item.language))).toEqual(new Set(['tr', 'en']))
  expect(new Set(digitizeCases.map(item => item.source))).toEqual(new Set(['pdf', 'scan']))
})

test('normalizes labels, counts duplicates once, and measures types within real matches', () => {
  const score = scoreDigitizeFields([['E-posta adresi', 'email'], ['İşe başlama tarihi', 'date'], ['Ad soyad', 'text']], [
    { label: 'E-posta adresi:', inferredType: 'text' },
    { label: 'E-posta adresi', inferredType: 'email' },
    { label: 'İŞE BAŞLAMA TARİHİ', inferredType: 'date', bbox: {} },
  ], 'tr')
  expect(score).toEqual({ expected: 3, detected: 3, matched: 2, correctTypes: 1, boxedMatches: 1 })
  expect(digitizeAccuracy(score)).toEqual({ fieldF1: 2 / 3, typeAccuracy: 1 / 2 })
})
