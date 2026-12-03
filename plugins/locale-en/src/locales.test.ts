import type { AddressFormatDef, LocaleRegistry } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { registerEnglishLocales } from './locales.js'
import { usStates } from './us-states.js'

test('publishes authoritative USPS option values and a shared address contribution', async () => {
  const formats: AddressFormatDef[] = []
  const locales: LocaleRegistry = {
    registerMessages(locale, messages) {
      expect(locale).toBe('en')
      expect(messages['form.addressCountry']).toBe('Country or territory')
    },
    registerAddressFormat(format) { formats.push(format) },
    registerPhoneMeta() {},
  }
  registerEnglishLocales(locales)
  const us = formats.find(format => format.country === 'US')
  expect(us?.fields.find(field => field.key === 'region')).toMatchObject({ dataSource: 'locale-en/us-states', required: true })
  expect(formats.map(({ country }) => country)).toEqual(['TR', 'US', 'CA', 'ZZ'])
  const options = await usStates.fetch({}, { tenantId: 'fixture', locale: 'en', signal: new AbortController().signal })
  expect(options).toHaveLength(56)
  expect(new Set(options.map(option => option.value)).size).toBe(56)
  expect(options).toContainEqual({ value: 'PR', label: { en: 'Puerto Rico' } })
  expect(options).toContainEqual({ value: 'DC', label: { en: 'District of Columbia' } })
  expect(usStates.paramsSchema.safeParse({ extra: true }).success).toBe(false)
})
