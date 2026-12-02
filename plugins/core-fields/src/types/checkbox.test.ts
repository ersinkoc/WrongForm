import { expect, test } from 'vitest'
import { consentParts } from '../consent-links.js'
import { checkboxField } from './checkbox.js'

test('requires a checked value for consent and preserves an explicit decline in exports', () => {
  const props = checkboxField.propsSchema.parse({})
  expect(checkboxField.isEmpty?.(true, props)).toBe(false)
  expect(checkboxField.isEmpty?.(false, props)).toBe(true)
  expect(checkboxField.valueSchema?.(props).safeParse(false)).toMatchObject({ success: true, data: false })
  expect(checkboxField.export?.cells(false, props, 'en')).toEqual([false])
  expect(checkboxField.propsSchema.safeParse({ text: { en: ' ' } }).success).toBe(false)
})

test('recognizes HTTP links in consent text and leaves unsupported links as text', () => {
  expect(consentParts('Read [the terms](https://example.test/terms).')).toEqual([
    { offset: 0, text: 'Read ' }, { offset: 5, text: 'the terms', href: 'https://example.test/terms' }, { offset: 44, text: '.' },
  ])
  expect(consentParts('Keep [this](file:///example) as text.')).toEqual([
    { offset: 0, text: 'Keep [this](file:///example) as text.' },
  ])
})
