import { localeFieldData } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { addressField } from '../types/address.js'
import { printAddress } from './address.js'

const data = localeFieldData([{ pluginId: 'locale-fixture', contribution: {
  country: 'TR', printTemplate: '{neighborhood}\n{line1}\n{postalCode} {city} / {region}', fields: [
    { key: 'neighborhood', label: { tr: 'Mahalle' }, required: false },
    { key: 'line1', label: { tr: 'Adres' }, required: true },
    { key: 'postalCode', label: { tr: 'Posta kodu' }, required: false },
    { key: 'region', label: { tr: 'İl' }, required: true,
      choices: { kind: 'list', options: [{ value: '34', label: { tr: 'İstanbul' } }] } },
    { key: 'city', label: { tr: 'İlçe' }, required: true,
      choices: { kind: 'dependent', parent: 'region', byValue: { '34': [{ value: 'fixture', label: { tr: 'Kadıköy' } }] } } },
  ],
} }])
const props = addressField.propsSchema.parse({ country: 'TR', useAddressOptions: true })
const context = { locale: 'tr', defaultLocale: 'tr', showEmpty: false, fieldData: data }
const answer = { country: 'TR', line1: 'Örnek Sokak 1', city: 'fixture', region: '34', postalCode: '34710', extra: { neighborhood: 'Örnek Mahalle' } }

test('resolves both address codes in the locked country print template', () => {
  expect(printAddress(answer, props, context)).toBe('Örnek Mahalle\nÖrnek Sokak 1\n34710 Kadıköy / İstanbul\nTürkiye')
  expect(printAddress({ ...answer, city: 'Eski İlçe' }, props, context)).toContain('34710 Eski İlçe / İstanbul')
})

test('prints legacy free text and falls back without a template or known country code', () => {
  const old = { country: 'Unknown country', line1: 'Example Street', city: 'Example city' }
  expect(printAddress(old, props, context)).toBe('Example Street\nExample city\nUnknown country')
  expect(printAddress(undefined, props, context)).toBeUndefined()
})
