import { v } from '@oxog/vld'
import { defineFieldType, matchSafePattern, phoneMetadata } from '@wrongform/plugin-sdk/client'
import type { FieldData, RegisteredPhoneMetadata } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

const countryCode = v.string().trim().regex(/^[A-Za-z]{2}$/u).toUpperCase()
const propsSchema = v.strictObject({
  defaultCountry: countryCode.meta({ 'x-wrongform-ui': 'phone-country' }).exactOptional(),
  countries: v.array(countryCode).refine(values => new Set(values).size === values.length, 'Select each country once.')
    .meta({ 'x-wrongform-ui': 'phone-country-list' }).default([]),
})
const internationalNumber = v.string().regex(/^\+[1-9][0-9]{1,14}$/u).meta({ examples: ['+12025550146'] })

export type PhoneProps = v.infer<typeof propsSchema>

function configuredCountries({ defaultCountry, countries }: PhoneProps): readonly string[] {
  return defaultCountry ? [...new Set([defaultCountry, ...countries])] : countries
}

export function phonePlans(props: PhoneProps, data: FieldData | undefined): readonly RegisteredPhoneMetadata[] {
  const countries = configuredCountries(props)
  if (!countries.length) return []
  const metadata = phoneMetadata(data)
  return countries.flatMap(code => metadata[code] ?? [])
}

function matchesNational(number: string, plan: RegisteredPhoneMetadata): boolean {
  return /^[0-9]{1,15}$/u.test(number) && matchSafePattern(number, `^(?:${plan.nationalPattern})$`).matched
}

export function phoneMatchesPlan(value: string, plan: RegisteredPhoneMetadata): boolean {
  return value.startsWith(plan.callingCode) && matchesNational(value.slice(plan.callingCode.length), plan)
}

export function normalizePhone(text: string, plan?: RegisteredPhoneMetadata): string {
  const trimmed = text.trim()
  const value = trimmed.replace(/[\s().-]/gu, '')
  if (!plan || !value || value.startsWith('+')) return value || trimmed
  const prefix = plan.nationalPrefix
  const national = prefix && value.startsWith(prefix) && !matchesNational(value, plan) && matchesNational(value.slice(prefix.length), plan)
    ? value.slice(prefix.length) : value
  return `${plan.callingCode}${national}`
}

export const phoneField = defineFieldType<PhoneProps, string>({
  name: 'phone', version: 1, kind: 'field', category: 'basic', icon: 'phone',
  label: { en: 'Phone number', tr: 'Telefon numarası' }, propsSchema, defaultProps: { countries: [] }, pii: true,
  exprType: 'string', valueSchema: () => internationalNumber,
  isEmpty: textValue.isEmpty,
  normalize(raw, props, data) {
    return typeof raw === 'string' ? normalizePhone(raw, phonePlans(props, data)[0]) : null
  },
  validate(value, props, { fieldData }) {
    if (!configuredCountries(props).length || phonePlans(props, fieldData).some(plan => phoneMatchesPlan(value, plan))) return []
    return [{
      code: 'core-fields.phone_country',
      message: { en: 'Enter a number in one of the selected country formats.', tr: 'Seçili ülkelerden birinin telefon biçimine uygun bir numara gir.' },
    }]
  },
  pluginDependencies(props, data) {
    return [...new Set(phonePlans(props, data).map(plan => plan.pluginId))]
  },
  check(node, _schema, data) {
    const parsed = propsSchema.safeParse(node.props)
    if (!parsed.success) return []
    const metadata = phoneMetadata(data)
    return configuredCountries(parsed.data).flatMap(country => metadata[country] ? [] : [{
      code: 'core-fields.phone_country_unavailable', severity: 'error',
      path: ['nodes', node.id, 'props', parsed.data.defaultCountry === country ? 'defaultCountry' : 'countries'],
      message: `Phone numbering plan for ${country} is unavailable.`,
    }])
  },
  export: textValue.export,
  ai: { digitize: { type: 'phone' }, description: 'An international phone string with a leading plus and the country code.' },
})
