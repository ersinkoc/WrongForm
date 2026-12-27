import { expect, test } from 'vitest'
import { buildPluginConfig, initialPluginField, parsePluginJson, pluginFields, pluginValues } from './plugin-config.js'

test('keeps explicit overrides and untouched properties separate from inherited values', () => {
  const original = { active: true, limit: 7, label: 'first', mode: 'auto', extra: { keep: true } }
  const fields = pluginFields({ type: 'object', properties: {
    active: { type: 'boolean' }, limit: { type: 'integer' }, label: { type: 'string' },
    mode: { enum: ['auto', null] }, inherited: { type: 'integer', default: 4 }, omitted: { type: 'number' },
  } }, original)
  expect(fields.map(field => field.kind)).toEqual(['boolean', 'integer', 'string', 'enum', 'integer', 'number'])
  const draft = Object.fromEntries(fields.flatMap((field, index) => [
    [`${field.key}-override`, index < 4], [field.key, ['false', '0', '', '1'][index]],
  ]))
  expect(buildPluginConfig(fields, original, draft)).toEqual({ active: false, limit: 0, label: '', mode: null, extra: { keep: true } })
  expect(buildPluginConfig(fields, original, { ...draft, 'plugin-field-1': '0.5' })).toBeNull()
  expect(buildPluginConfig(fields, original, { ...draft, 'plugin-field-3-override': false }))
    .toEqual({ active: false, limit: 0, label: '', extra: { keep: true } })
})

test('edits composite and existing incompatible values as JSON', () => {
  const fields = pluginFields({ type: 'object', properties: {
    nested: { type: 'object' }, nullable: { type: ['string', 'null'] }, previous: { type: 'string' },
  } }, { previous: [1, 2] })
  expect(fields.map(field => field.kind)).toEqual(['json', 'json', 'json'])
  for (const field of fields) expect(initialPluginField(field, null)).toBe('null')
  expect(buildPluginConfig(fields, {}, { 'plugin-field-0-override': true, 'plugin-field-0': '{' })).toBeNull()
  expect(parsePluginJson('{"nested":{"value":[null,2,false]}}')).toEqual({ nested: { value: [null, 2, false] } })
  expect(parsePluginJson('{"bad":1e400}')).toBeNull()
  expect(parsePluginJson('[1]')).toBeNull()
})

test('lists stored, default and unnamed values for reading', () => {
  expect(pluginValues({ type: 'object', properties: {
    limit: { type: 'integer', title: 'Limit', default: 4 }, active: { type: 'boolean', default: true }, open: { type: 'string' },
  } }, { limit: 0, extra: null })).toEqual([
    { name: 'limit', label: 'Limit', value: 0, inherited: false },
    { name: 'active', label: 'active', value: true, inherited: true },
    { name: 'open', label: 'open', value: undefined, inherited: true },
    { name: 'extra', label: 'extra', value: null, inherited: false },
  ])
  expect(pluginValues({}, {})).toEqual([])
})
