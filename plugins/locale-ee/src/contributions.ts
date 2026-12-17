import { v } from '@oxog/vld'
import { defineFieldType, defineFunction } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'
import { normalizeIsikukood, parseIsikukood } from './isikukood.js'

const propsSchema = v.strictObject({})
const valueSchema = v.string()
export type IsikukoodProps = v.infer<typeof propsSchema>

export const isikukoodField = defineFieldType<IsikukoodProps, string>({
  name: 'isikukood', version: 1, kind: 'field', category: 'locale', icon: 'text', pii: true,
  label: { en: 'Estonian personal identification code', et: 'Isikukood' },
  propsSchema, defaultProps: {}, exprType: 'string', valueSchema: () => valueSchema,
  normalize: normalizeIsikukood,
  validate: value => parseIsikukood(value) ? [] : [{
    code: 'locale-ee.isikukood',
    message: { en: 'Enter a valid 11-digit Estonian personal identification code.', et: 'Sisesta kehtiv 11-kohaline isikukood.' },
  }],
  ai: { description: 'Estonian personal identification code with an encoded Gregorian birth date and a checksum.',
    digitize: { type: 'id-number', country: 'EE' } },
})

export const birthDateFunction = defineFunction({
  name: 'ee.birthDateFromIsikukood', signature: { params: [{ type: 'string' }], returns: 'date' },
  impl: ([value]) => parseIsikukood(value)?.birthDate ?? null,
})

export const sexFunction = defineFunction({
  name: 'ee.sexFromIsikukood', signature: { params: [{ type: 'string' }], returns: 'string' },
  impl: ([value]) => parseIsikukood(value)?.sex ?? null,
})

export function registerIsikukood({ fields, functions }: Pick<FormContributionRegistries, 'fields' | 'functions'>) {
  fields.register(isikukoodField)
  functions.register(birthDateFunction)
  functions.register(sexFunction)
}
