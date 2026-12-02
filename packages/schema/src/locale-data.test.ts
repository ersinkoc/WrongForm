import { expect, test } from 'vitest'
import { localeFieldData, phoneMetadata } from './locale-data.js'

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
