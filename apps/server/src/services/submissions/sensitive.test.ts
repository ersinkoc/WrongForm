import { emptySchema } from '@wrongform/kernel'
import type { FormSchema } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import { mergeProtectedResponseValues, partitionResponseValues, redactResponseValues } from './sensitive.js'

const base = { typeVersion: 1, props: {}, layout: { span: 12 } } as const
const schema = {
  ...emptySchema('en'),
  pages: [{ id: 'pg_first', title: { en: 'Intake' }, children: ['nd_title', 'nd_section', 'nd_orders'] }],
  nodes: {
    nd_title: { ...base, id: 'nd_title', key: 'title', kind: 'field', type: 'core-fields/text' },
    nd_section: { ...base, id: 'nd_section', kind: 'section', type: 'core-display/section', children: ['nd_email'] },
    nd_email: { ...base, id: 'nd_email', key: 'email', kind: 'field', type: 'core-fields/email', sensitive: true },
    nd_orders: { ...base, id: 'nd_orders', key: 'orders', kind: 'repeat', type: 'core-fields/repeat', children: ['nd_item', 'nd_contacts'] },
    nd_item: { ...base, id: 'nd_item', key: 'item', kind: 'field', type: 'core-fields/text' },
    nd_contacts: { ...base, id: 'nd_contacts', key: 'contacts', kind: 'repeat', type: 'core-fields/repeat', children: ['nd_name', 'nd_phone'] },
    nd_name: { ...base, id: 'nd_name', key: 'contact', kind: 'field', type: 'core-fields/text' },
    nd_phone: { ...base, id: 'nd_phone', key: 'phone', kind: 'field', type: 'core-fields/phone', sensitive: true },
  },
} satisfies FormSchema

test('partitions nested repeated rows by the immutable publication and reconstructs the original values', () => {
  const values = {
    title: 'Order', email: 'sensitive@example.test', legacy_field: 'legacy',
    orders: [
      { item: 'First', contacts: [{ contact: 'Review', phone: '+1234567890' }, { contact: 'Approver' }] },
      { item: 'Second', contacts: [] },
    ],
  }
  const { plain, sensitive } = partitionResponseValues(schema, values)
  expect(plain).toEqual({ title: 'Order', orders: [
    { item: 'First', contacts: [{ contact: 'Review' }, { contact: 'Approver' }] },
    { item: 'Second', contacts: [] },
  ] })
  expect(sensitive).toEqual({ email: 'sensitive@example.test', legacy_field: 'legacy', orders: [
    { contacts: [{ phone: '+1234567890' }, {}] }, {},
  ] })
  expect(mergeProtectedResponseValues(schema, plain, sensitive)).toEqual(values)
  expect(redactResponseValues(schema, plain, values, false)).toEqual({
    title: 'Order', email: '••••', orders: [
      { item: 'First', contacts: [{ contact: 'Review', phone: '••••' }, { contact: 'Approver' }] },
      { item: 'Second', contacts: [] },
    ],
  })
  expect(redactResponseValues(schema, plain, plain, true)).toEqual({
    title: 'Order', email: '••••', orders: [
      { item: 'First', contacts: [{ contact: 'Review', phone: '••••' }, { contact: 'Approver', phone: '••••' }] },
      { item: 'Second', contacts: [] },
    ],
  })
})

test('preserves public-only rows and sends malformed historical repeat values into the protected part', () => {
  const plain = { title: '', orders: [{ item: 'Visible', contacts: [] }], email: null }
  expect(partitionResponseValues(schema, plain)).toEqual({
    plain: { title: '', orders: [{ item: 'Visible', contacts: [] }] }, sensitive: { email: null },
  })
  const legacy = { title: 'Legacy', orders: 'Old value' }
  const partitioned = partitionResponseValues(schema, legacy)
  expect(partitioned).toEqual({ plain: { title: 'Legacy' }, sensitive: { orders: 'Old value' } })
  expect(mergeProtectedResponseValues(schema, partitioned.plain, partitioned.sensitive)).toEqual(legacy)
  expect(() => mergeProtectedResponseValues(schema, { orders: [] }, { orders: [{}] }))
    .toThrow(expect.objectContaining({ code: 'encryption.invalid_values' }))
})
