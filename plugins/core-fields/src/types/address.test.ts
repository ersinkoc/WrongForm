import { localeFieldData } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { addressField, addressPart, availableAddresses, editAddress } from './address.js'

const data = localeFieldData([{ pluginId: 'locale-en', contribution: { country: 'TR', printTemplate: '{city}', fields: [
  { key: 'city', label: { en: 'District', tr: 'İlçe' }, required: true },
  { key: 'postalCode', label: { en: 'Postal code', tr: 'Posta kodu' }, required: true, pattern: '^[0-9]{5}$' },
  { key: 'neighborhood', label: { en: 'Neighborhood', tr: 'Mahalle' }, required: false },
] } }])
const props = addressField.propsSchema.parse({ country: 'TR' })
const context = { locale: 'tr', now: '2026-12-02T10:00:00Z', path: ['sample'], expressionProps: {}, fieldData: data }

test('derives available countries and checks their required address components and patterns', () => {
  expect(availableAddresses(props, data).map(format => format.country)).toEqual(['TR'])
  expect(addressField.pluginDependencies?.(props, data)).toEqual(['locale-en'])
  const invalid = { country: 'TR', city: '', line1: '', postalCode: 'a3471' }
  expect(addressField.validate?.(invalid, props, context)).toMatchObject([
    { code: 'core-fields.address_component', path: ['city'] }, { code: 'core-fields.address_component', path: ['postalCode'] },
  ])
  expect(addressField.validate?.({ ...invalid, city: 'Kadıköy', postalCode: '34710' }, props, context)).toEqual([])
  expect(addressField.validate?.({ ...invalid, country: 'US' }, props, context)).toMatchObject([{ code: 'core-fields.address_country' }])
})

test('keeps only declared components and leaves a country-only response empty', () => {
  const address = { country: 'TR', city: '', line1: '' }
  expect(addressField.normalize?.(address, props, data)).toBeNull()
  const filled = editAddress(address, 'TR', 'neighborhood', 'Örnek Mahalle')
  expect(addressPart(filled, 'toString')).toBe('')
  expect(addressField.normalize?.({ ...filled, extra: { ...filled.extra, stray: 'outside format' } }, props, data))
    .toEqual(filled)
  expect(editAddress(filled, 'US', 'city', 'New York')).toEqual({ country: 'US', city: 'New York', line1: '' })
})

test('uses the general format for an explicitly configured country without listing the fallback as a country', () => {
  const fallback = {
    country: 'ZZ', pluginId: 'locale-en', printTemplate: '{line1}\n{city}',
    fields: [{ key: 'line1', label: { en: 'Street address' }, required: true }],
  }
  const custom = { locales: { address: { ...data.locales.address, ZZ: fallback } } }
  const germany = addressField.propsSchema.parse({ country: 'DE' })
  expect(availableAddresses(germany, custom)).toEqual([{ ...fallback, country: 'DE' }])
  expect(addressField.pluginDependencies?.(germany, custom)).toEqual(['locale-en'])
  expect(availableAddresses(addressField.propsSchema.parse({}), custom).map(entry => entry.country)).toEqual(['TR'])
})
