import { expect, test } from 'vitest'
import { addressMetadata, localeFieldData, phoneMetadata } from './locale-data.js'

test('resolves country-specific metadata over defaults in stable order', () => {
  const us = { country: 'US', callingCode: '+1', nationalPattern: '[2-9][0-9]{9}', example: '(202) 555-0146' }
  const tr = { country: 'TR', callingCode: '+90', nationalPattern: '[2-9][0-9]{9}', example: '5XX XXX XX XX', nationalPrefix: '0' }
  const local = { ...tr, example: '0 5XX XXX XX XX' }
  const entries = [
    { pluginId: 'locale-en', contribution: tr }, { pluginId: 'locale-tr', contribution: local },
    { pluginId: 'locale-en', contribution: us }, { pluginId: 'other', contribution: { ...us, callingCode: '1' } },
  ]
  const resolved = localeFieldData(entries)
  expect(resolved).toEqual(localeFieldData(entries.toReversed()))
  expect(resolved.locales.phone).toEqual({
    TR: { ...local, pluginId: 'locale-tr' },
    US: { ...us, pluginId: 'locale-en' },
  })
  expect(Object.keys(resolved.locales.phone)).toEqual(['TR', 'US'])
  expect(Object.isFrozen(resolved.locales.phone.TR)).toBe(true)
  expect(phoneMetadata(resolved)).toEqual(resolved.locales.phone)
  expect(phoneMetadata(undefined)).toEqual({})
})


test('loads one valid address format per active country without affecting phone metadata', () => {
  const basic = { country: 'TR', fields: [{ key: 'city', label: { en: 'District' }, required: true }], printTemplate: '{city}' }
  const regional = { ...basic, printTemplate: 'TR {city}' }
  const candidate = [
    { pluginId: 'locale-en', contribution: basic },
    { pluginId: 'locale-tr', contribution: regional },
    { pluginId: 'anything', contribution: { ...basic, country: 'US', fields: [{ key: 'constructor', label: { en: 'Invalid' }, required: false }] } },
  ]
  const resolved = localeFieldData(candidate)
  expect(resolved).toEqual(localeFieldData(candidate.toReversed()))
  expect(addressMetadata(resolved)).toEqual({ TR: { ...regional, pluginId: 'locale-tr' } })
  expect(phoneMetadata(resolved)).toEqual({})
  expect(addressMetadata({ locales: { phone: {} } })).toEqual({})
})
