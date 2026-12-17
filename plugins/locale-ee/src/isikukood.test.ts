import { addressMetadata, localeFieldData, phoneMetadata } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { birthDateFunction, isikukoodField, sexFunction } from './contributions.js'
import { gdprConsent, gdprNotice } from './gdpr-blocks.js'
import { parseIsikukood } from './isikukood.js'
import { address, phone } from './locales.js'

test.each([
  ['10001019989', '1800-01-01', 'male'],
  ['10001019997', '1800-01-01', 'male'],
  ['10001019870', '1800-01-01', 'male'],
  ['29912319996', '1899-12-31', 'female'],
  ['40002289992', '1900-02-28', 'female'],
  ['60002299990', '2000-02-29', 'female'],
  ['59602299966', '2096-02-29', 'male'],
])('decodes the date and recorded sex of checksum fixture %s', (value, birthDate, sex) => {
  expect(parseIsikukood(value)).toEqual({ birthDate, sex })
  expect(birthDateFunction.impl([value])).toBe(birthDate)
  expect(sexFunction.impl([value])).toBe(sex)
})

test.each(['30002299998', '50002309998', '70001019995', '10001019996', '59602299８66',
  '1000 1019997', '100010199970', 10001019997, null])('rejects invalid identifiers %s', value => {
  expect(parseIsikukood(value)).toBeNull()
  expect(birthDateFunction.impl([typeof value === 'string' ? value : null])).toBeNull()
})

test('marks the field sensitive and shares its local validation with expression functions', () => {
  const context = { now: '2026-01-01T00:00:00Z', locale: 'et', path: [], expressionProps: {} }
  const value = ' 59602299966 '
  expect(isikukoodField.pii).toBe(true)
  expect(isikukoodField.normalize?.(value, {})).toBe(value.trim())
  expect(isikukoodField.validate?.(value.trim(), {}, context)).toEqual([])
  expect(isikukoodField.validate?.('50002309998', {}, context)?.[0]?.code).toBe('locale-ee.isikukood')
})

test('registers Estonian contact formats and independent notice and consent blocks', () => {
  const data = localeFieldData([phone, address].map(contribution => ({ pluginId: 'locale-ee', contribution })))
  expect(phoneMetadata(data).EE).toMatchObject({ callingCode: '+372', pluginId: 'locale-ee' })
  const format = addressMetadata(data).EE
  expect(format?.printTemplate).toContain('{postalCode} {city}')
  expect(format?.fields.find(({ key }) => key === 'postalCode')).toMatchObject({ required: true, pattern: '^[0-9]{5}$' })
  expect(Object.values(gdprNotice.fragment.nodes).every(node => node.kind === 'display')).toBe(true)
  const consent = Object.values(gdprConsent.fragment.nodes).find(node => node.kind === 'field')
  expect(consent).toMatchObject({ type: 'core-fields/checkbox', props: { text: { et: expect.any(String) } } })
  expect(consent).not.toHaveProperty('defaultValue')
  expect(consent).not.toHaveProperty('rules')
})
