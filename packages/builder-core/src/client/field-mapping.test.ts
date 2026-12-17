import { emptySchema } from '@wrongform/schema'
import type { FieldNode, FormSchema } from '@wrongform/schema'
import { expect, test } from 'vitest'
import { catalogProperties } from './catalog-properties.js'
import { sensitiveTextFields } from './field-mapping.js'

test('limits checkout sources to reachable sensitive text fields outside repeats', () => {
  const name = {
    id: 'nd_01', kind: 'field', type: 'sample/text', typeVersion: 1, props: {}, sensitive: true,
    key: 'name', layout: { span: 12 },
  } satisfies FieldNode
  const draft: FormSchema = { ...emptySchema('en'), pages: [{ id: 'pg_01', children: [
    'nd_02', 'nd_03', 'nd_04', 'nd_05', 'nd_06', 'nd_07', 'nd_08', 'nd_09', 'nd_01',
  ] }], nodes: {
    nd_01: name,
    nd_02: { id: 'nd_02', kind: 'section', type: 'core-fields/section', typeVersion: 1,
      props: {}, children: ['nd_01'], layout: { span: 12 } },
    nd_03: { ...name, id: 'nd_03', key: 'public_name', sensitive: false },
    nd_04: { ...name, id: 'nd_04', key: 'number', type: 'sample/number' },
    nd_05: { id: 'nd_05', kind: 'repeat', type: 'core-fields/repeat', typeVersion: 1,
      props: {}, children: ['nd_10'], key: 'group', layout: { span: 12 } },
    nd_06: { ...name, id: 'nd_06', key: 'hidden', logic: { visible: 'false' } },
    nd_07: { ...name, id: 'nd_07', key: 'disabled', logic: { enabled: 'false' } },
    nd_08: { ...name, id: 'nd_08', key: 'static', type: 'core-fields/hidden' },
    nd_10: { ...name, id: 'nd_10', key: 'repeated_name' },
  } }
  expect(sensitiveTextFields(draft, { fields: new Map([
    ['sample/text', { exprType: 'string', version: 1 }],
    ['sample/number', { exprType: 'number', version: 1 }],
    ['core-fields/hidden', { exprType: 'string', version: 1 }],
  ]) })).toEqual([name])
})

test('loads localized field-mapping slots from the catalog and rejects empty or oversized metadata', () => {
  const descriptor = { type: 'object', title: 'Buyer details', description: 'Select the buyer fields', 'x-wrongform-ui': 'field-mapping' }
  const slots = { buyer_name: { en: 'First name', tr: 'Ad' }, email: { en: 'Email' } }
  const inspect = (fields: object) => catalogProperties({
    type: 'object', properties: { checkoutFields: { ...descriptor, 'x-wrongform-fields': fields } },
  })
  expect(inspect(slots)).toEqual([{
    name: 'checkoutFields', kind: 'field-mapping', required: false, title: descriptor.title, description: descriptor.description,
    slots: [{ key: 'buyer_name', label: slots.buyer_name }, { key: 'email', label: slots.email }],
  }])
  expect(inspect({})).toEqual([])
  expect(inspect({ 'invalid key': { en: 'Invalid key' } })).toEqual([])
  expect(inspect(Object.fromEntries(Array.from({ length: 17 }, (_, index) => ['slot_' + index, { en: 'Slot ' + index }])))).toEqual([])
})
