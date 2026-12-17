import { v } from '@oxog/vld'
import { defineFieldType } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries, Text } from '@wrongform/plugin-sdk/client'
import { isPostalCode, isTaxId, isVatId, normalizeText, normalizeVatId } from './identifiers.js'

const propsSchema = v.strictObject({})
const valueSchema = v.string()
export type Props = v.infer<typeof propsSchema>

function textField(name: 'steuer-id' | 'ust-idnr' | 'plz', label: Text, message: Text,
  normalize: (value: unknown) => string, check: (value: unknown) => boolean, description: string) {
  return defineFieldType<Props, string>({
    name, version: 1, kind: 'field', category: 'locale', icon: 'text', pii: name !== 'plz',
    label, propsSchema, defaultProps: {}, exprType: 'string', valueSchema: () => valueSchema,
    normalize, validate: value => check(value) ? [] : [{ code: 'locale-de.' + name, message }],
    ai: { description },
  })
}

export const taxIdField = textField('steuer-id', { en: 'German tax identification number', de: 'Steuerliche Identifikationsnummer' },
  { en: 'Enter a valid 11-digit German tax identification number.', de: 'Geben Sie eine gültige elfstellige Steuer-Identifikationsnummer ein.' },
  normalizeText, isTaxId, 'Personal German tax identification number with an 11-digit format and check digit.')

export const vatIdField = textField('ust-idnr', { en: 'German VAT identification number', de: 'Umsatzsteuer-Identifikationsnummer' },
  { en: 'Enter DE followed by nine digits.', de: 'Geben Sie DE gefolgt von neun Ziffern ein.' },
  normalizeVatId, isVatId, 'Checks the format of a German VAT identification number: DE followed by nine digits.')

export const postalCodeField = textField('plz', { en: 'German postal code', de: 'Postleitzahl' },
  { en: 'Enter a five-digit German postal code.', de: 'Geben Sie eine fünfstellige deutsche Postleitzahl ein.' },
  normalizeText, isPostalCode, 'A five-digit German postal code stored as text to preserve leading zeroes.')

export function registerFields(fields: FormContributionRegistries['fields']) {
  fields.register(taxIdField)
  fields.register(vatIdField)
  fields.register(postalCodeField)
}
