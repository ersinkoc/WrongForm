import { localeFieldData } from '@wrongform/plugin-sdk/client'
import { expect, test } from 'vitest'
import { phoneField } from './phone.js'

test('preserves the international prefix and validates the canonical phone string', () => {
  const props = phoneField.propsSchema.parse({})
  const normalized = phoneField.normalize?.('  +1 (202) 555-0146  ', props)
  expect(normalized).toBe('+12025550146')
  const schema = phoneField.valueSchema?.(props)
  expect(schema?.safeParse(normalized).success).toBe(true)
  expect(schema?.safeParse('+123456789012345').success).toBe(true)
  for (const invalid of ['2025550146', '+02025550146', '+1234567890123456', '+1', '+1 202 555 0146 ext 2', '--']) {
    expect(schema?.safeParse(phoneField.normalize?.(invalid, props)).success).toBe(false)
  }
  expect(phoneField.normalize?.(12025550146, props)).toBeNull()
  expect(phoneField.normalize?.('  ', props)).toBe('')
  expect(phoneField.pii).toBe(true)
})

test('uses the selected numbering plan for both national input and canonical validation', () => {
  const fieldData = localeFieldData([
    { pluginId: 'locale-en', contribution: { country: 'TR', callingCode: '+90', nationalPrefix: '0',
      nationalPattern: '[1-9][0-9]{9}', example: '5XX XXX XX XX' } },
    { pluginId: 'locale-us', contribution: { country: 'US', callingCode: '+1', nationalPrefix: '1',
      nationalPattern: '[2-9][0-9]{2}[2-9][0-9]{6}', example: '(202) 555-0146' } },
  ])
  const props = phoneField.propsSchema.parse({ defaultCountry: 'tr', countries: ['us'] })
  expect(props).toEqual({ defaultCountry: 'TR', countries: ['US'] })
  expect(phoneField.normalize?.('0 (555) 000 00 00', props, fieldData)).toBe('+905550000000')
  expect(phoneField.normalize?.('+1 (202) 555-0146', props, fieldData)).toBe('+12025550146')
  expect(phoneField.normalize?.('1 (202) 555-0146', { countries: ['US'] }, fieldData)).toBe('+12025550146')
  const context = { locale: 'en', now: '2026-03-16T12:15:00Z', path: [], expressionProps: {}, fieldData }
  expect(phoneField.validate?.('+905550000000', props, context)).toEqual([])
  expect(phoneField.validate?.('+12025550146', props, context)).toEqual([])
  expect(phoneField.validate?.('+90555', props, context)).toMatchObject([{ code: 'core-fields.phone_country' }])
  expect(phoneField.validate?.('+442079460000', props, context)).toMatchObject([{ code: 'core-fields.phone_country' }])
  expect(phoneField.pluginDependencies?.(props, fieldData)).toEqual(['locale-en', 'locale-us'])
  expect(phoneField.propsSchema.safeParse({ countries: ['tr', 'TR'] }).success).toBe(false)
  expect(phoneField.propsSchema.toJSONSchema()).toMatchObject({ properties: {
    defaultCountry: { type: 'string', 'x-wrongform-ui': 'phone-country' },
    countries: { type: 'array', 'x-wrongform-ui': 'phone-country-list' },
  } })
})
