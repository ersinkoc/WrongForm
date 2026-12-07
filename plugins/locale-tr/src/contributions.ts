import { v } from '@oxog/vld'
import { defineFieldType, defineFunction, defineValidator } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries, Text } from '@wrongform/plugin-sdk/client'
import { isValidTckn, isValidTrIban, isValidVkn, normalizeIdentifier } from './identifiers.js'

const propsSchema = v.strictObject({})
const identifierValue = v.string()
export type IdentifierProps = v.infer<typeof propsSchema>

function identifierField(name: 'tckn' | 'vkn', label: Text, message: Text, check: (value: unknown) => boolean, description: string) {
  return defineFieldType<IdentifierProps, string>({
    name, version: 1, kind: 'field', category: 'locale', icon: 'text', label, pii: true,
    propsSchema, defaultProps: {}, exprType: 'string', valueSchema: () => identifierValue,
    normalize: normalizeIdentifier,
    validate: value => check(value) ? [] : [{ code: `locale-tr.${name}`, message }],
    ai: { description, ...(name === 'tckn' && { digitize: { type: 'id-number' as const, country: 'TR' } }) },
  })
}

export const tcknField = identifierField('tckn',
  { en: 'Turkish ID number', tr: 'T.C. kimlik numarası' },
  { en: 'Enter an 11-digit Turkish ID number with valid check digits.', tr: 'Kontrol haneleri doğru olan 11 haneli T.C. kimlik numarasını gir.' },
  isValidTckn, 'A Turkish identity number with an 11-digit format and two check digits.')

export const vknField = identifierField('vkn',
  { en: 'Turkish tax number', tr: 'Vergi kimlik numarası' },
  { en: 'Enter a 10-digit Turkish tax number with a valid check digit.', tr: 'Kontrol hanesi doğru olan 10 haneli vergi kimlik numarasını gir.' },
  isValidVkn, 'A Turkish tax number with a 10-digit format and a check digit. Leading zeros are preserved.')

const identifierSignature = { params: [{ type: 'string' }], returns: 'boolean' } as const

export const tcknFunction = defineFunction({
  name: 'tr.isValidTckn', signature: identifierSignature,
  impl: ([value]) => isValidTckn(value),
})

export const vknFunction = defineFunction({
  name: 'tr.isValidVkn', signature: identifierSignature,
  impl: ([value]) => isValidVkn(value),
})

export const trIbanValidator = defineValidator({
  name: 'tr-iban', appliesTo: ['string'], paramsSchema: propsSchema, messageKey: 'locale-tr.tr-iban',
  validate: value => isValidTrIban(value) ? null : {
    code: 'locale-tr.tr-iban',
    message: { en: 'Enter a valid 26-character Turkish IBAN.', tr: 'Türkiye biçimine uygun 26 karakterli bir IBAN gir.' },
  },
  ai: { description: 'Checks the Turkish 26-character IBAN format, reserved zero and MOD97-10 checksum.' },
})

export function registerIdentifierFields(fields: FormContributionRegistries['fields']) {
  fields.register(tcknField)
  fields.register(vknField)
}

export function registerIdentifiers({ fields, validators, functions }: Pick<FormContributionRegistries, 'fields' | 'validators' | 'functions'>) {
  registerIdentifierFields(fields)
  validators.register(trIbanValidator)
  functions.register(tcknFunction)
  functions.register(vknFunction)
}
