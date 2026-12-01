import { expect, test } from 'vitest'
import { radioField } from './radio.js'

const options = [
  { value: 'morning', label: { en: 'Morning', tr: 'Sabah' }, description: { tr: '10.00' } },
  { value: 'evening', label: { en: 'Evening', tr: 'Akşam' } },
]

test('stores the selected option value and preserves localized options', () => {
  const props = radioField.propsSchema.parse({ options, columns: 2 })
  expect(props.options).toEqual(options)
  const values = radioField.valueSchema?.(props) ?? expect.unreachable('Expected the single-selection value schema')
  expect(values.safeParse('morning')).toMatchObject({ success: true, data: 'morning' })
  expect(values.safeParse('Morning').success).toBe(false)
  expect(values.safeParse('missing').success).toBe(false)
  expect(radioField.export?.cells('morning', props, 'tr')).toEqual(['morning'])
})

test('rejects invalid keys, blank labels, duplicated options and invalid columns', () => {
  const [first, second] = options
  for (const invalid of [[], [first, first], [{ ...first, value: '' }], [{ ...second, label: { tr: '  ' } }]]) {
    expect(radioField.propsSchema.safeParse({ options: invalid }).success).toBe(false)
  }
  expect(radioField.propsSchema.safeParse({ options, columns: 0 }).success).toBe(false)
  expect(radioField.propsSchema.safeParse({ options, columns: 5 }).success).toBe(false)
})
