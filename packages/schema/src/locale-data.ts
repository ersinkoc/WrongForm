import { v } from '@oxog/vld'

const phoneShape = {
  country: v.string().regex(/^[A-Z]{2}$/u),
  callingCode: v.string().regex(/^\+[1-9][0-9]{0,2}$/u),
  nationalPattern: v.string().min(1).max(1024),
  example: v.string().min(1).max(80),
  nationalPrefix: v.string().regex(/^[0-9]{1,4}$/u).exactOptional(),
}
const phone = v.object(phoneShape)
const sourcedPhone = v.object({ ...phoneShape, pluginId: v.string() })
const locales = v.object({ phone: v.record(sourcedPhone) })

export type PhoneMeta = Readonly<v.infer<typeof phone>>
export type RegisteredPhoneMetadata = Readonly<v.infer<typeof sourcedPhone>>
export type LocaleFieldData = Readonly<{ locales: {
  readonly phone: Readonly<Record<string, RegisteredPhoneMetadata>>
} }>

function priority({ country, pluginId }: RegisteredPhoneMetadata): number {
  return pluginId === `locale-${country.toLowerCase()}` ? 0 : pluginId === 'locale-en' ? 1 : 2
}

export function localeFieldData(entries: readonly { readonly pluginId: string; readonly contribution: unknown }[]): LocaleFieldData {
  const available = entries.flatMap(({ pluginId, contribution }) => {
    const parsed = phone.safeParse(contribution)
    return parsed.success ? [Object.freeze({ ...parsed.data, pluginId })] : []
  })
  available.sort((a, b) => {
    if (a.country !== b.country) return a.country < b.country ? -1 : 1
    return priority(b) - priority(a) || b.pluginId.localeCompare(a.pluginId, 'en')
  })
  const phones = Object.fromEntries(available.map(item => [item.country, item]))
  return Object.freeze({ locales: Object.freeze({ phone: Object.freeze(phones) }) })
}

export function phoneMetadata(data: Readonly<Record<string, unknown>> | undefined): LocaleFieldData['locales']['phone'] {
  return locales.safeParse(data?.locales).data?.phone ?? {}
}
