import type { FieldNode } from '@wrongform/plugin-sdk/client'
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

test('validates structured addresses with the same pinned choices and preserves legacy text', () => {
  const structured = localeFieldData([{ pluginId: 'locale-tr', contribution: { country: 'TR', printTemplate: '{city} / {region}', fields: [
    { key: 'region', label: { tr: 'İl' }, required: true, choices: { kind: 'list', options: [
      { value: '06', label: { tr: 'Ankara' } }, { value: '34', label: { tr: 'İstanbul' } },
    ] } },
    { key: 'city', label: { tr: 'İlçe' }, required: true, choices: { kind: 'dependent', parent: 'region', byValue: {
      '06': [{ value: '06-cankaya', label: { tr: 'Çankaya' } }], '34': [{ value: '34-kadikoy', label: { tr: 'Kadıköy' } }],
    } } },
  ] } }])
  const validate = (value: { region: string; city: string }, useAddressOptions?: true) => addressField.validate?.(
    { country: 'TR', line1: 'Örnek Sokak', ...value }, { countries: [], ...(useAddressOptions && { useAddressOptions }) },
    { locale: 'tr', now: '2026-01-01T00:00:00Z', path: [], expressionProps: {}, fieldData: structured },
  )
  expect(validate({ region: '34', city: '34-kadikoy' }, true)).toEqual([])
  expect(validate({ region: '34', city: '06-cankaya' }, true)).toMatchObject([{ code: 'core-fields.address_option', path: ['city'] }])
  expect(validate({ region: '70', city: '34-kadikoy' }, true)).toMatchObject([
    { code: 'core-fields.address_option', path: ['region'] }, { code: 'core-fields.address_option', path: ['city'] },
  ])
  expect(validate({ region: 'İstanbul', city: 'Kadıköy' })).toEqual([])
})


test('exports every address component without changing stored region codes or legacy text', () => {
  const node: FieldNode = { id: 'nd_address', kind: 'field', type: 'core-fields/address', typeVersion: 1, key: 'postal',
    layout: { span: 12 }, props, label: { en: 'Office', tr: 'Ofis' } }
  const columns = addressField.export?.columns(node, props)
  expect(columns?.map(({ suffix }) => suffix)).toEqual(['line1', 'line2', 'city', 'region', 'postalCode', 'country', 'extra'])
  expect(columns?.find(column => column.suffix === 'region')?.label.tr).toBe('Ofis · İl/bölge')
  expect(addressField.export?.cells({ country: 'TR', line1: 'Örnek Sokak', city: '34-kadikoy', region: '34',
    postalCode: '34710', extra: { neighborhood: 'Örnek Mahalle' } }, props, 'tr')).toEqual([
    'Örnek Sokak', null, '34-kadikoy', '34', '34710', 'TR', '{"neighborhood":"Örnek Mahalle"}',
  ])
  expect(addressField.export?.cells({ country: 'TR', line1: 'Örnek Sokak', city: 'Kadıköy', region: 'İstanbul' }, props, 'tr'))
    .toEqual(['Örnek Sokak', null, 'Kadıköy', 'İstanbul', null, 'TR', null])
  expect(addressField.export?.cells(undefined, props, 'tr')).toEqual(Array.from({ length: 7 }, () => null))
})
