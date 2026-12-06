import { resolveText } from '@wrongform/plugin-sdk/client'
import type { Address, RegisteredAddressMetadata } from '@wrongform/plugin-sdk/client'
import { addressChoices, addressPart } from './types/address.js'

export function formatAddress(value: Address, { format, countryLabel, locale, defaultLocale, useAddressOptions }: {
  readonly format: RegisteredAddressMetadata | undefined
  readonly countryLabel: string
  readonly locale: string
  readonly defaultLocale: string
  readonly useAddressOptions: boolean | undefined
}): string {
  const template = format?.printTemplate ?? '{line1}\n{line2}\n{city} {region} {postalCode}'
  const body = template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/gu, (_, key: string) => {
    if (key === 'country') return countryLabel
    const stored = addressPart(value, key)
    const choices = useAddressOptions ? format?.fields.find(part => part.key === key)?.choices : undefined
    if (!choices) return stored
    const selected = addressChoices(choices, value).find(option => option.value === stored)
    return selected ? resolveText(selected.label, locale, defaultLocale) || stored : stored
  })
  const lines = body.split('\n').map(line => line.trim()).filter(Boolean)
  if (!template.includes('{country}') && countryLabel) lines.push(countryLabel)
  return lines.join('\n')
}
