import { expect, test } from 'vitest'
import { checkboxesField } from './checkboxes.js'
import { radioField } from './radio.js'
import { selectField } from './select.js'

const options = [{ value: 'a', label: { en: 'A' }, image: 'fil_a', alt: { en: 'Letter A' } }, { value: 'b', label: { en: 'B' } }]

test('reads fields saved before variants and refuses unknown ones', () => {
  for (const field of [radioField, checkboxesField, selectField]) {
    expect(field.propsSchema.parse({ options })).toMatchObject({ variant: 'default', options })
    expect(field.propsSchema.safeParse({ options, variant: 'cards' }).success).toBe(false)
  }
})

test('validates and exports answers alike in every variant', () => {
  for (const variant of ['default', 'buttons', 'images'] as const) {
    for (const field of [radioField, selectField]) {
      const schema = field.valueSchema?.(field.propsSchema.parse({ options, variant }) as never) ?? expect.unreachable('Expected a value schema')
      expect([schema.safeParse('a').success, schema.safeParse('c').success]).toEqual([true, false])
    }
    const props = checkboxesField.propsSchema.parse({ options, variant })
    expect(checkboxesField.valueSchema?.(props).safeParse(['a', 'b']).success).toBe(true)
    expect(checkboxesField.export?.cells(['a'], props, 'en')).toEqual(['["a"]'])
  }
})
