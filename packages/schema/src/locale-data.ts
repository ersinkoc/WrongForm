import { v } from '@oxog/vld'
import { textSchema } from './validators.js'

const phoneShape = {
  country: v.string().regex(/^[A-Z]{2}$/u),
  callingCode: v.string().regex(/^\+[1-9][0-9]{0,2}$/u),
  nationalPattern: v.string().min(1).max(1024),
  example: v.string().min(1).max(80),
  nationalPrefix: v.string().regex(/^[0-9]{1,4}$/u).exactOptional(),
}
const phone = v.object(phoneShape)
const sourcedPhone = v.object({ ...phoneShape, pluginId: v.string() })
const addressField = v.object({
  key: v.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,62}$/u).refine(key => !['constructor', 'prototype', 'country', 'extra'].includes(key), 'Use an address component key.'),
  label: textSchema,
  required: v.boolean(),
  dataSource: v.string().min(1).exactOptional(),
  pattern: v.string().min(1).max(1024).exactOptional(),
})
const addressShape = {
  country: phoneShape.country,
  fields: v.array(addressField).min(1).refine(fields => new Set(fields.map(({ key }) => key)).size === fields.length, 'Use distinct address fields.'),
  printTemplate: v.string().min(1),
}
const address = v.object(addressShape)
const sourcedAddress = v.object({ ...addressShape, pluginId: v.string() })
const locales = v.object({ phone: v.record(sourcedPhone) })
const addressLocales = v.object({ address: v.record(sourcedAddress) })

export type PhoneMeta = Readonly<v.infer<typeof phone>>
export type RegisteredPhoneMetadata = Readonly<v.infer<typeof sourcedPhone>>
export type RegisteredAddressMetadata = Readonly<v.infer<typeof sourcedAddress>>
export type LocaleFieldData = Readonly<{ locales: {
  readonly phone: Readonly<Record<string, RegisteredPhoneMetadata>>
  readonly address: Readonly<Record<string, RegisteredAddressMetadata>>
} }>

type SourcedCountry = { readonly country: string; readonly pluginId: string }

function priority({ country, pluginId }: SourcedCountry): number {
  return pluginId === `locale-${country.toLowerCase()}` ? 0 : pluginId === 'locale-en' ? 1 : 2
}

function byCountry<T extends SourcedCountry>(available: T[]): Readonly<Record<string, T>> {
  available.sort((a, b) => {
    if (a.country !== b.country) return a.country < b.country ? -1 : 1
    return priority(b) - priority(a) || b.pluginId.localeCompare(a.pluginId, 'en')
  })
  return Object.freeze(Object.fromEntries(available.map(item => [item.country, item])))
}

export function localeFieldData(entries: readonly { readonly pluginId: string; readonly contribution: unknown }[]): LocaleFieldData {
  const phones: RegisteredPhoneMetadata[] = []
  const addresses: RegisteredAddressMetadata[] = []
  for (const { pluginId, contribution } of entries) {
    const number = phone.safeParse(contribution)
    if (number.success) phones.push(Object.freeze({ ...number.data, pluginId }))
    const format = address.safeParse(contribution)
    if (format.success) addresses.push(Object.freeze({ ...format.data, pluginId }))
  }
  return Object.freeze({ locales: Object.freeze({ phone: byCountry(phones), address: byCountry(addresses) }) })
}

export function phoneMetadata(data: Readonly<Record<string, unknown>> | undefined): LocaleFieldData['locales']['phone'] {
  return locales.safeParse(data?.locales).data?.phone ?? {}
}

export function addressMetadata(data: Readonly<Record<string, unknown>> | undefined): LocaleFieldData['locales']['address'] {
  return addressLocales.safeParse(data?.locales).data?.address ?? {}
}
