import type { FieldNode } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { printCommentedChoice } from '../print/commented-choice.js'
import { checkboxesCommentField, radioCommentField } from './commented-choice.js'

const choices = [
  { value: 'price', label: { en: 'Price', tr: 'Fiyat' }, comment: 'required', commentLabel: { en: 'What is a fair price?' } },
  { value: 'speed', label: { en: 'Speed', tr: 'Hız' } },
  { value: 'nothing', label: { en: 'Nothing', tr: 'Hiçbiri' }, comment: 'none' },
]
const props = checkboxesCommentField.propsSchema.parse({ choices, commentMaxLength: 10, maxSelected: 2 })
const single = radioCommentField.propsSchema.parse({ choices })
const context = { locale: 'en', now: '2026-12-25T10:00:00Z', path: [], expressionProps: {} }

test('validates option settings', () => {
  const accepts = (value: unknown) => checkboxesCommentField.propsSchema.safeParse(value).success
  expect(accepts({})).toBe(true)
  for (const value of [{ choices: [] }, { choices: [choices[0], choices[0]] }, { choices, minSelected: 4 }, { choices, minSelected: 2, maxSelected: 1 },
    { choices, comment: 'sometimes' }]) expect(accepts(value), JSON.stringify(value)).toBe(false)
})

test('keeps comments only for chosen options that take one', () => {
  const all = { price: ' 5\r\nor 6', speed: 'Slow', nothing: 'x' }
  expect(checkboxesCommentField.normalize?.({ selected: ['price', 'nothing'], comments: all }, props))
    .toEqual({ selected: ['price', 'nothing'], comments: { price: ' 5\nor 6' } })
  expect(radioCommentField.normalize?.({ selected: 'speed', comments: all }, single)).toEqual({ selected: 'speed', comments: { speed: 'Slow' } })
  expect(radioCommentField.normalize?.({ selected: 'speed', comments: { speed: '  ' } }, single)).toEqual({ selected: 'speed', comments: {} })
  expect(radioCommentField.normalize?.({ selected: 'speed' }, single)).toEqual({ selected: 'speed', comments: {} })
  for (const empty of [null, 'speed', { selected: [], comments: all }, { comments: all }]) {
    expect(checkboxesCommentField.normalize?.(empty, props), JSON.stringify(empty)).toBeNull()
  }
})

test('rejects unknown and repeated options', () => {
  const accepts = (value: unknown) => checkboxesCommentField.valueSchema(props).safeParse(checkboxesCommentField.normalize?.(value, props)).success
  expect(accepts({ selected: ['speed'], comments: { speed: 'Slow' } })).toBe(true)
  for (const value of [{ selected: ['other'] }, { selected: ['speed', 'speed'] }, { selected: ['speed'], comments: { other: 'x' } }]) {
    expect(accepts(value), JSON.stringify(value)).toBe(false)
  }
  expect(radioCommentField.valueSchema(single).safeParse({ selected: 'other', comments: {} }).success).toBe(false)
})

test('requires and limits the comment of a chosen option', () => {
  const issues = (selected: string[], comments: Record<string, string> = {}) => checkboxesCommentField.validate?.({ selected, comments }, props, context)
  expect(issues(['price'])).toEqual([{ code: 'core-fields.comment_required', path: ['comments', 'price'],
    message: { en: 'Price: Enter a comment.', tr: 'Fiyat: Bir yorum yaz.' } }])
  expect(issues(['speed', 'nothing'])).toEqual([])
  expect(issues(['speed'], { speed: 'Much too slow' })).toMatchObject([{ code: 'core-fields.text_too_long', path: ['comments', 'speed'] }])
  expect(issues(['price', 'speed', 'nothing'], { price: '5' })).toMatchObject([{ code: 'core-fields.choices_max' }])
  expect(radioCommentField.validate?.({ selected: 'price', comments: {} }, single, context)).toHaveLength(1)
})

test('exports the selection and each comment, and prints them together', () => {
  const node: FieldNode = { id: 'nd_01', kind: 'field', type: 'core-fields/checkboxes-comment', typeVersion: 1, key: 'topics', layout: { span: 12 }, label: { en: 'Topics' }, props }
  const value = { selected: ['price', 'speed'], comments: { price: '5' } }
  expect(checkboxesCommentField.export?.columns(node, props).map(column => [column.suffix, column.label.en])).toEqual([
    ['', 'Topics'], ['comment.price', 'Topics · Price · What is a fair price?'], ['comment.speed', 'Topics · Speed · Comment']])
  expect(checkboxesCommentField.export?.cells(value, props, 'en')).toEqual(['["price","speed"]', '5', null])
  expect(radioCommentField.export?.cells({ selected: 'speed', comments: { speed: 'Slow' } }, single, 'en')).toEqual(['speed', null, 'Slow'])
  expect(radioCommentField.export?.cells(undefined, single, 'en')).toEqual([null, null, null])
  const print = { locale: 'tr', defaultLocale: 'en', showEmpty: false }
  expect(printCommentedChoice(value, props, print)).toEqual({ rows: [{ label: 'Fiyat', values: ['5'] }, { label: 'Hız', values: [] }] })
  expect(printCommentedChoice({ selected: 'nothing', comments: {} }, single, print)).toBe('Hiçbiri')
  expect(printCommentedChoice(value, props, { ...print, showAllOptions: true })).toEqual({ items: [
    { label: 'Fiyat: 5', checked: true }, { label: 'Hız', checked: true }, { label: 'Hiçbiri', checked: false }] })
  expect(printCommentedChoice(undefined, props, print)).toBeNull()
  expect(printCommentedChoice(undefined, props, { ...print, showEmpty: true })).toBe('')
})
