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

test('loads bounded address choices and rejects unknown or forward parent bindings', () => {
  const region = { key: 'region', required: true, label: { en: 'Province' }, choices: { kind: 'list', options: [
    { value: '06', label: { tr: 'Ankara' } }, { value: '34', label: { tr: 'İstanbul' } },
  ] } }
  const city = { key: 'city', required: true, label: { en: 'District' }, choices: { kind: 'dependent', parent: 'region', byValue: {
    '06': [{ value: '06-cankaya', label: { tr: 'Çankaya' } }], '34': [{ value: '34-kadikoy', label: { tr: 'Kadıköy' } }],
  } } }
  const resolve = (fields: unknown[]) => addressMetadata(localeFieldData([{ pluginId: 'locale-tr', contribution: {
    country: 'TR', printTemplate: '{city}, {region}', fields,
  } }]))
  expect(resolve([region, city]).TR?.fields[1]?.choices).toEqual(city.choices)
  expect(resolve([city, region]).TR).toBeUndefined()
  expect(resolve([region, { ...city, choices: { ...city.choices, byValue: { '99': city.choices.byValue['34'] } } }]).TR).toBeUndefined()
  expect(resolve([{ ...region, choices: { ...region.choices, options: [region.choices.options[0], region.choices.options[0]] } }, city]).TR).toBeUndefined()
})
