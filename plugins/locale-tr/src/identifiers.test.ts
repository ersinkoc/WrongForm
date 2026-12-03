import { describe, expect, it } from 'vitest'
import manifest from '../wrongform.plugin.js'
import { tcknField, vknField, trIbanValidator, tcknFunction, vknFunction } from './contributions.js'
import { isValidTckn, isValidVkn } from './identifiers.js'

const generatedTckn = '12345098710'
const generatedVkn = '0123456789'

const now = '2026-01-01T00:00:00Z'
const context = { now, locale: 'tr', path: [], expressionProps: {} }

describe('Turkish identifiers', () => {
  it('checks both TCKN check digits, the ASCII format and the first digit', () => {
    expect(isValidTckn(` ${generatedTckn}\t`)).toBe(true)
    expect(isValidTckn('65432178994')).toBe(true)
    for (const value of ['12345098720', '12345098711', '02345098710', '1234509871', '1234509871٠', 12345098710, null]) {
      expect(isValidTckn(value)).toBe(false)
    }
  })

  it('checks VKN and preserves a leading zero', () => {
    expect(isValidVkn(generatedVkn)).toBe(true)
    expect(isValidVkn(' 1234509875 ')).toBe(true)
    for (const value of ['0123456780', '123450987', '12345098754', '12345 9875', '012345678９', 1234509875, null]) {
      expect(isValidVkn(value)).toBe(false)
    }
  })

  it('shares normalizers and checksum behavior with the PII fields and WFX', () => {
    expect(tcknField.pii).toBe(true)
    expect(vknField.pii).toBe(true)
    expect(tcknField.normalize?.(` ${generatedTckn} `, {})).toBe(generatedTckn)
    expect(vknField.normalize?.(` ${generatedVkn} `, {})).toBe(generatedVkn)
    expect(tcknField.validate?.(generatedTckn, {}, context)).toEqual([])
    expect(vknField.validate?.(generatedVkn, {}, context)).toEqual([])
    expect(tcknField.validate?.('12345098711', {}, context)?.[0]?.code).toBe('locale-tr.tckn')
    expect(vknField.validate?.('0123456780', {}, context)?.[0]?.code).toBe('locale-tr.vkn')
    expect(manifest.functionsNamespace).toBe('tr')
    expect(tcknFunction.name).toBe('tr.isValidTckn')
    expect(vknFunction.name).toBe('tr.isValidVkn')
    expect(tcknFunction.impl([generatedTckn])).toBe(true)
    expect(tcknFunction.impl(['12345098711'])).toBe(false)
    expect(vknFunction.impl([generatedVkn])).toBe(true)
    expect(vknFunction.impl(['0123456780'])).toBe(false)
  })

  it('checks the TR national IBAN structure and the published MOD97 example', () => {
    const check = (value: string) => trIbanValidator.validate(value, {}, context)
    expect(check('tr33 0006 1005 1978 6457 8413 26')).toBeNull()
    for (const value of ['TR340006100519786457841326', 'TR33000610051978645784132',
      'TR080006110519786457841326', 'DE89370400440532013000', 'TR33000610051978645784ß6']) {
      expect(check(value)?.code).toBe('locale-tr.tr-iban')
    }
  })
})
