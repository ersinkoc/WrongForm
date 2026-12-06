import { EvaluationBudget, standardFunctions } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { overlayBindingResolver } from './bindings.js'

const input = {
  locale: 'tr', values: { name: 'ilgi', date: '2026-12-06', invalidDate: '2026-02-31', account: '(555) 020 0001', approved: true, image: 'scoped file' },
  context: { submission: { number: '3' } }, functions: new Map(standardFunctions.map(definition => [definition.name, definition])),
  display(key: string) { return key === 'name' ? 'İlgi kaydı' : undefined },
}

test('honors formatted field values, locale and explicit scalar modifiers', () => {
  const pick = overlayBindingResolver(input)
  expect(pick({ kind: 'field', key: 'name' })).toEqual({ kind: 'text', value: 'İlgi kaydı' })
  expect(pick({ kind: 'field', key: 'name', format: 'upper' })).toEqual({ kind: 'text', value: 'İLGİ' })
  expect(pick({ kind: 'field', key: 'date', format: 'date:dd.MM.yyyy' })).toEqual({ kind: 'text', value: '06.12.2026' })
  expect(pick({ kind: 'field', key: 'invalidDate', format: 'date:dd.MM.yyyy' })).toEqual({ kind: 'text', value: '2026-02-31' })
  expect(pick({ kind: 'field', key: 'account', format: 'digits' })).toEqual({ kind: 'text', value: '5550200001' })
})

test('resolves WFX and separates mark, local image and QR values', () => {
  const pick = overlayBindingResolver({ ...input, verificationUrl: 'https://example.invalid/v/0123456789' })
  expect(pick({ kind: 'expr', expr: '$submission.number' })).toEqual({ kind: 'text', value: '3' })
  expect(pick({ kind: 'check', key: 'approved', equals: true, mark: 'check' })).toEqual({ kind: 'mark', mark: 'check' })
  expect(pick({ kind: 'check', key: 'approved', equals: 'true', mark: 'check' })).toBeUndefined()
  expect(pick({ kind: 'image', key: 'image' })).toEqual({ kind: 'image', key: 'image' })
  expect(pick({ kind: 'qr', content: 'verify' })).toEqual({ kind: 'qr', value: 'https://example.invalid/v/0123456789' })
  expect(pick({ kind: 'qr', content: 'name' })).toEqual({ kind: 'qr', value: 'ilgi' })
})

test('omits empty and non-text values and refuses invalid expressions', () => {
  const pick = overlayBindingResolver(input)
  expect(pick({ kind: 'field', key: 'unknown' })).toBeUndefined()
  expect(pick({ kind: 'image', key: 'unknown' })).toBeUndefined()
  expect(pick({ kind: 'qr', content: 'true' })).toBeUndefined()
  expect(pick({ kind: 'qr', content: 'verify' })).toBeUndefined()
  expect(() => pick({ kind: 'expr', expr: '(' })).toThrow(SyntaxError)
})


test('shares the expression budget across placements', () => {
  const pick = overlayBindingResolver({ ...input, budget: new EvaluationBudget(1) })
  expect(pick({ kind: 'expr', expr: '1' })).toEqual({ kind: 'text', value: '1' })
  expect(() => pick({ kind: 'expr', expr: '1' })).toThrow(RangeError)
})
