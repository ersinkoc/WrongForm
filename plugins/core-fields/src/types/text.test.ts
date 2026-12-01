import { expect, test } from 'vitest'
import { textField } from './text.js'
import { textareaField } from './textarea.js'

const context = { locale: 'en', now: '2026-12-01T10:00:00Z', path: [], expressionProps: {} }

test('normalizes short text and formats masks without losing excessive input', () => {
  const normalize = (value: unknown, props: unknown) => textField.normalize?.(value, textField.propsSchema.parse(props))
  expect(normalize(null, {})).toBeNull()
  expect(normalize('hello\r\nworld', { transform: 'upper' })).toBe('HELLO WORLD')
  expect(normalize('HELLO', { transform: 'lower' })).toBe('hello')
  expect(normalize('hello world', { transform: 'title' })).toBe('Hello World')
  expect(normalize('1234', { mask: '##-##' })).toBe('12-34')
  expect(normalize('12-34', { mask: '##-##' })).toBe('12-34')
  expect(normalize('12345', { mask: '##-##' })).toBe('12345')
  expect(normalize('🙂👋', { mask: '#-#' })).toBe('🙂-👋')
  expect(normalize('🙂-👋', { mask: '#-#' })).toBe('🙂-👋')
  expect(normalize('id-AB', { mask: 'id-##', transform: 'upper' })).toBe('id-AB')
  expect(textField.validate?.('12345', textField.propsSchema.parse({ mask: '##-##' }), context))
    .toMatchObject([{ code: 'core-fields.text_mask' }])
})

test('normalizes long text newlines and enforces the browser character length on the server', () => {
  const props = textareaField.propsSchema.parse({ maxLength: 4 })
  expect(textareaField.normalize?.('a\r\nb\rc', props)).toBe('a\nb\nc')
  expect(textareaField.isEmpty?.(' \t\n', props)).toBe(true)
  expect(textareaField.isEmpty?.('', props)).toBe(true)
  expect(textareaField.validate?.('ab🙂', props, context)).toEqual([])
  expect(textareaField.validate?.('abc🙂', props, context)).toMatchObject([{ code: 'core-fields.text_too_long' }])
  expect(textareaField.export?.cells(undefined, props, 'en')).toEqual([null])
})
