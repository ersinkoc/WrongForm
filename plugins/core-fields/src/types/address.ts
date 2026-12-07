import { v } from '@oxog/vld'
import { addressMetadata, addressSchema, matchSafePattern, resolveText } from '@wrongform/plugin-sdk/client'
import type { Address, AddressChoices, FieldData, FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { exportComponentLabel } from './export-label.js'

const countryCode = v.string().regex(/^[A-Z]{2}$/u)
const propsSchema = v.strictObject({
  country: countryCode.meta({ 'x-wrongform-ui': 'address-country' }).exactOptional(),
  countries: v.array(countryCode).meta({ 'x-wrongform-ui': 'address-country-list' }).default([]),
  useAddressOptions: v.boolean().exactOptional(),
})
const parts = ['line1', 'line2', 'city', 'region', 'postalCode'] as const
const exportParts = [
  { key: 'line1', label: { en: 'Street address', tr: 'Sokak adresi' } },
  { key: 'line2', label: { en: 'Address line 2', tr: 'Ek adres satırı' } },
  { key: 'city', label: { en: 'City or district', tr: 'İlçe/şehir' } },
  { key: 'region', label: { en: 'State or region', tr: 'İl/bölge' } },
  { key: 'postalCode', label: { en: 'Postal code', tr: 'Posta kodu' } },
  { key: 'country', label: { en: 'Country', tr: 'Ülke' } },
  { key: 'extra', label: { en: 'Additional address components', tr: 'Ek adres bileşenleri' } },
] as const
type AddressPart = typeof parts[number]
export type AddressProps = v.infer<typeof propsSchema>

function corePart(key: string): key is AddressPart {
  return parts.some(part => part === key)
}

export function addressPart(address: Address | null, key: string): string {
  if (corePart(key)) return address?.[key] ?? ''
  const extra = address?.extra
  return extra && Object.hasOwn(extra, key) ? extra[key] ?? '' : ''
}

export function addressChoices(choices: AddressChoices, address: Address | null) {
  if (choices.kind === 'list') return choices.options
  const parent = addressPart(address, choices.parent)
  return Object.hasOwn(choices.byValue, parent) ? choices.byValue[parent] ?? [] : []
}

export function editAddress(address: Address | null, country: string, key: string, value: string): Address {
  const current = address?.country === country ? address : { country, line1: '', city: '' }
  if (corePart(key)) return { ...current, [key]: value }
  const extra = value ? { ...current.extra, [key]: value } : { ...current.extra }
  if (!value) delete extra[key]
  return { ...current, extra }
}

export function availableAddresses(props: AddressProps, data: FieldData | undefined) {
  const formats = addressMetadata(data)
  const allowed = props.country ? [props.country] : props.countries.length ? props.countries : Object.keys(formats)
  const fallback = formats.ZZ
  return [...new Set(allowed)].flatMap(country => {
    if (country === 'ZZ') return []
    const format = formats[country]
    return format ? [format] : fallback ? [{ ...fallback, country }] : []
  })
}

function normalizeAddress(raw: unknown, props: AddressProps, data: FieldData | undefined) {
  const result = addressSchema.safeParse(raw)
  if (!result.success) return null
  const answer = result.data
  const format = availableAddresses(props, data).find(option => option.country === answer.country)
  const containsData = (value: Address) => parts.some(key => Boolean(value[key]?.trim()))
    || Object.values(value.extra ?? {}).some(part => Boolean(part.trim()))
  if (!format) return containsData(answer) ? answer : null
  let normalized: Address = { country: answer.country, line1: '', city: '' }
  for (const { key } of format.fields) {
    const value = addressPart(answer, key)
    if (value) normalized = editAddress(normalized, answer.country, key, value)
  }
  return containsData(normalized) ? normalized : null
}

const addressValue = addressSchema.meta({ examples: [{ country: 'TR', line1: 'Örnek Sokak 1', city: 'Kadıköy', region: 'İstanbul', postalCode: '34710' }] })
export const addressField: Extract<FieldTypeDef<AddressProps, Address>, { kind: 'field' }> = {
  name: 'address', version: 1, kind: 'field', category: 'locale', icon: 'text', pii: true,
  label: { en: 'Address', tr: 'Adres' }, propsSchema, defaultProps: { countries: [], useAddressOptions: true },
  exprType: { kind: 'record', fields: { country: 'string', line1: 'string', line2: 'string', city: 'string', region: 'string', postalCode: 'string', extra: 'record' } },
  valueSchema: () => addressValue,
  normalize: normalizeAddress,
  check(node, _schema, data) {
    const props = propsSchema.safeParse(node.props).data
    if (!props) return []
    const formats = availableAddresses(props, data)
    const configured = props.country ? [props.country] : [...new Set(props.countries)]
    if (formats.length && (!configured.length || configured.length === formats.length)) return []
    return [{ code: 'core-fields.address_format_unavailable', severity: 'error', path: ['nodes', node.id, 'props', props.country ? 'country' : 'countries'],
      message: 'Enable a matching address format for every selected country.' }]
  },
  pluginDependencies(props, data) {
    return [...new Set(availableAddresses(props, data).map(format => format.pluginId))]
  },
  validate(value, props, { fieldData }) {
    const format = availableAddresses(props, fieldData).find(option => option.country === value.country)
    if (!format) return [{ code: 'core-fields.address_country', path: ['country'],
      message: { en: 'Choose an allowed address country.', tr: 'İzin verilen bir adres ülkesi seç.' } }]
    return format.fields.flatMap(part => {
      const answer = addressPart(value, part.key).trim()
      const invalidOption = Boolean(answer && props.useAddressOptions && part.choices
        && !addressChoices(part.choices, value).some(option => option.value === answer))
      const invalid = answer ? part.pattern !== undefined && !matchSafePattern(answer, part.pattern).matched : part.required
      if (!invalid && !invalidOption) return []
      const en = resolveText(part.label, 'en', 'tr') || part.key
      const tr = resolveText(part.label, 'tr', 'en') || part.key
      const path = corePart(part.key) ? [part.key] : ['extra', part.key]
      return invalidOption ? [{ code: 'core-fields.address_option', path,
        message: { en: `Choose an available option for ${en}.`, tr: `${tr} için listeden geçerli bir seçenek seç.` } }]
        : [{ code: 'core-fields.address_component', path,
          message: { en: `Enter a valid value for ${en}.`, tr: `${tr} için geçerli bir değer gir.` } }]
    })
  },
  export: {
    columns: node => exportParts.map(({ key, label }) => ({ suffix: key, label: exportComponentLabel(node, label, key) })),
    cells: address => exportParts.map(({ key }) => {
      const value = address?.[key]
      if (typeof value === 'string') return value || null
      return value && Object.keys(value).length > 0 ? JSON.stringify(value) : null
    }),
  },
  ai: { digitize: { type: 'address' }, description: 'Postal address with regional fields from enabled country formats. Can use a fixed country or a list of allowed countries.' },
}
