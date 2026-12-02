import { expect, test } from 'vitest'
import { richTextField, richTextContent } from './richtext.js'

const context = { locale: 'en', now: '2026-03-16T12:15:00Z', path: [], expressionProps: {} }

test('round-trips marked text and list content as a limited document', () => {
  const props = richTextField.propsSchema.parse({})
  const document = { blocks: [
    { kind: 'paragraph', runs: [{ text: 'Hello', bold: true }, { text: ' there', italic: true }] },
    { kind: 'list', ordered: true, items: [[{ text: 'Details', href: 'https://example.test/guide' }], [{ text: 'Finish' }]] },
  ] } as const
  const schema = richTextField.valueSchema?.(props)
  const value = schema?.parse(document) ?? expect.unreachable()
  expect(value).toEqual(document)
  expect(richTextContent(value)).toBe('Hello there\nDetails\nFinish')
  expect(richTextField.export?.cells(value, props, 'en')).toEqual(['Hello there\nDetails\nFinish'])
  expect(richTextField.isEmpty?.(value, props)).toBe(false)
  expect(richTextField.isEmpty?.({ blocks: [{ kind: 'paragraph', runs: [{ text: ' ' }] }] }, props)).toBe(true)
  expect(schema?.safeParse({ blocks: [{ kind: 'paragraph', runs: [{ text: 'Other', href: 'ftp://example.test/file' }] }] }).success).toBe(false)
  expect(schema?.safeParse({ blocks: [{ kind: 'image', src: 'https://example.test/image' }] }).success).toBe(false)
})

test('applies formatting permissions and length to the submitted document', () => {
  const props = richTextField.propsSchema.parse({ marks: ['italic'], maxLength: 4 })
  const bold = { blocks: [{ kind: 'paragraph' as const, runs: [{ text: 'Test', bold: true as const }] }] }
  const short = { blocks: [{ kind: 'paragraph' as const, runs: [{ text: 'Test', italic: true as const }] }] }
  const long = { blocks: [{ kind: 'paragraph' as const, runs: [{ text: 'Test!' }] }] }
  expect(richTextField.validate?.(bold, props, context)).toMatchObject([{ code: 'core-fields.rich_text_marks' }])
  expect(richTextField.validate?.(short, props, context)).toEqual([])
  expect(richTextField.validate?.(long, props, context)).toMatchObject([{ code: 'core-fields.rich_text_length' }])
})
