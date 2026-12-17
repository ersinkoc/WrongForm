import { addressMetadata, localeFieldData, phoneMetadata } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { postalCodeField, taxIdField, vatIdField } from './contributions.js'
import { gdprConsent, gdprNotice } from './gdpr-blocks.js'
import { isPostalCode, isTaxId, isVatId } from './identifiers.js'
import { address, phone } from './locales.js'

test('validates the German tax ID checksum and ignores surrounding whitespace', () => {
  expect(isTaxId(' 55492670836 ')).toBe(true)
  expect(isTaxId('20012345000')).toBe(true)
  for (const value of ['55492670837', '05492670831', '5549267083', '55492670836０', '55492 670836', 55492670836]) {
    expect(isTaxId(value)).toBe(false)
  }
})

test('validates VAT format separately from the five-digit postal code', () => {
  expect(isVatId(' de123456789 ')).toBe(true)
  for (const value of ['123456789', 'AT123456789', 'DE12345678', 'DE123456789-00001', 'DE 123456789', 'DE12345678９']) {
    expect(isVatId(value)).toBe(false)
  }
  expect(isPostalCode(' 01067 ')).toBe(true)
  for (const value of ['1067', 'DE-01067', '010678', '01 067', 1067]) expect(isPostalCode(value)).toBe(false)
})

test('uses the same validation for sensitive identifiers and preserves postal code leading zeroes', () => {
  const context = { now: '2026-01-01T00:00:00Z', locale: 'de', path: [], expressionProps: {} }
  expect(taxIdField.pii).toBe(true)
  expect(vatIdField.pii).toBe(true)
  expect(vatIdField.normalize?.(' de123456789 ', {})).toBe('DE123456789')
  expect(postalCodeField.normalize?.(' 01067 ', {})).toBe('01067')
  expect(taxIdField.validate?.('55492670836', {}, context)).toEqual([])
  expect(taxIdField.validate?.('55492670837', {}, context)?.[0]?.code).toBe('locale-de.steuer-id')
  expect(vatIdField.validate?.('DE123456789', {}, context)).toEqual([])
  expect(postalCodeField.validate?.('01067', {}, context)).toEqual([])
})

test('registers German contact formats and independent notice and consent blocks', () => {
  const data = localeFieldData([phone, address].map(contribution => ({ pluginId: 'locale-de', contribution })))
  expect(phoneMetadata(data).DE).toMatchObject({ callingCode: '+49', nationalPrefix: '0' })
  expect(addressMetadata(data).DE).toMatchObject({ pluginId: 'locale-de', printTemplate: '{line2}\n{line1}\n{postalCode} {city}' })
  expect(addressMetadata(data).DE?.fields.find(({ key }) => key === 'postalCode')).toMatchObject({ required: true, pattern: '^[0-9]{5}$' })
  expect(Object.values(gdprNotice.fragment.nodes).every(node => node.kind === 'display')).toBe(true)
  const consent = Object.values(gdprConsent.fragment.nodes).find(node => node.kind === 'field')
  expect(consent).toMatchObject({ type: 'core-fields/checkbox', props: { text: { de: expect.any(String) } } })
  expect(consent).not.toHaveProperty('defaultValue')
  expect(consent).not.toHaveProperty('rules')
})
