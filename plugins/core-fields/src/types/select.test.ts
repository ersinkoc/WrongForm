import { expect, test } from 'vitest'
import { selectField } from './select.js'

test('shares the static choice contract and treats search as a presentation option', () => {
  const defaultProps = selectField.propsSchema.parse({})
  expect(defaultProps.searchable).toBe(false)
  expect(selectField.propsSchema.safeParse({ searchable: 'true' }).success).toBe(false)
  const props = selectField.propsSchema.parse({ searchable: true, options: [
    { value: 'planning', label: { en: 'Planning', tr: 'Planlama' } },
  ] })
  expect(selectField.valueSchema?.(props).safeParse('planning')).toMatchObject({ success: true, data: 'planning' })
  expect(selectField.valueSchema?.(props).safeParse('Planlama').success).toBe(false)
  expect(selectField.isEmpty?.('', props)).toBe(true)
})

test('shares the dataset choice source with the engine and accepts projected keys', () => {
  const optionsSource = { kind: 'dataset', datasetKey: 'offices', valueColumn: 'code', labelColumn: 'city' }
  const props = selectField.propsSchema.parse({ optionsSource })
  expect(props.optionsSource).toEqual(optionsSource)
  expect(selectField.valueSchema?.(props).safeParse('01').success).toBe(true)
  expect(selectField.valueSchema?.(props).safeParse('').success).toBe(false)
})
