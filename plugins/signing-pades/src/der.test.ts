import { expect, test } from 'vitest'
import { der, readAsn1Time, readCertificateValidity, readElement, sequence } from './der.js'

const text = new TextEncoder()
const utc = (value: string) => der(0x17, text.encode(value))
const generalized = (value: string) => der(0x18, text.encode(value))

test('reads mixed X.509 time encodings and the UTC year pivot', () => {
  const validity = readElement(sequence(utc('491231235959Z'), generalized('20500102000000Z')), 0)
  expect(readCertificateValidity(validity)).toEqual({
    start: Date.parse('2049-12-31T23:59:59Z'),
    end: Date.parse('2050-01-02T00:00:00Z'),
  })
  expect(readAsn1Time(readElement(utc('500101000000Z'), 0), 'certificate')).toBe(Date.parse('1950-01-01T00:00:00Z'))
})

test('rejects invalid calendars, fractional certificate seconds and reversed validity', () => {
  const incorrectDate = readElement(utc('250229000000Z'), 0)
  const fractional = readElement(generalized('20500102000000.125Z'), 0)
  const reversed = readElement(sequence(utc('260102000000Z'), utc('260101000000Z')), 0)
  expect(() => readAsn1Time(incorrectDate, 'certificate')).toThrow('Invalid ASN.1 time')
  expect(() => readAsn1Time(fractional, 'certificate')).toThrow('Invalid ASN.1 time')
  expect(readAsn1Time(fractional, 'timestamp')).toBe(Date.parse('2050-01-02T00:00:00.125Z'))
  expect(() => readCertificateValidity(reversed)).toThrow('Invalid X.509 certificate validity')
})
