import { expect, test } from 'vitest'
import { radioField } from './radio.js'
import { deviceField, languageField } from './session-info.js'

type CheckedNode = Parameters<NonNullable<typeof deviceField.check>>[0]
const node = (type: string, props: Record<string, unknown>, value?: string) => ({
  id: 'nd_01J00000000000000000000000', kind: 'field', type, typeVersion: 1, key: 'answer', props, layout: { span: 12 },
  ...(value !== undefined && { logic: { value } }),
}) as CheckedNode
const codes = (issues: readonly { readonly code: string }[] | undefined) => issues?.map(issue => issue.code)
const schema = {} as Parameters<NonNullable<typeof deviceField.check>>[1]

test('reads the language and the device from the server context', () => {
  expect(languageField.managedValueExpression?.({ display: 'hidden' })).toBe('$form.locale')
  for (const info of ['name', 'browser', 'os', 'type'] as const) {
    expect(deviceField.managedValueExpression?.({ info, display: 'text' })).toBe(`$link.device.${info}`)
  }
  expect(deviceField.managedValueExpression?.(deviceField.defaultProps)).toBe(deviceField.defaultValueExpression)
  expect(languageField.pii).toBeUndefined()
  expect(deviceField.pii).toBe(true)
})

test('only the hidden display removes the field from the form', () => {
  for (const display of ['text', 'notice', 'hidden'] as const) {
    expect(languageField.designOnly?.({ display })).toBe(display === 'hidden')
    expect(deviceField.designOnly?.({ info: 'name', display })).toBe(display === 'hidden')
  }
})

test('rejects a publication whose value does not come from the server', () => {
  const check = (field: typeof deviceField | typeof languageField, props: Record<string, unknown>, value?: string) =>
    codes(field.check?.(node(`core-fields/${field.name}`, props, value), schema))
  expect(check(languageField, {}, '$form.locale')).toEqual([])
  expect(check(deviceField, { info: 'os' }, '$link.device.os')).toEqual([])
  expect(check(languageField, {}, undefined)).toEqual(['core-fields.session_info_source'])
  expect(check(languageField, {}, "'tr'")).toEqual(['core-fields.session_info_source'])
  expect(check(deviceField, { info: 'os' }, '$link.device.name')).toEqual(['core-fields.session_info_source'])
})

test('offers a gender question that starts as personal data in both languages', () => {
  const [gender, ...others] = radioField.presets ?? []
  if (!gender) return expect.unreachable('Expected the gender preset')
  expect(others).toEqual([])
  expect(gender).toMatchObject({ name: 'gender', sensitive: true, label: { en: 'Gender', tr: 'Cinsiyet' } })
  const { options } = radioField.propsSchema.parse(gender.props)
  expect(options.map(option => option.value)).toEqual(['woman', 'man', 'another', 'undisclosed'])
  for (const { label } of options) expect(Object.keys(label)).toEqual(['en', 'tr'])
})
