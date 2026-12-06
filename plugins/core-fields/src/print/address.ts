import { addressSchema, formattingLocale } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext } from '@wrongform/plugin-sdk/client'
import { formatAddress } from '../address-format.js'
import { availableAddresses } from '../types/address.js'
import type { AddressProps } from '../types/address.js'

export function printAddress(value: unknown, props: AddressProps, context: FieldPrintContext): string | undefined {
  const answer = addressSchema.safeParse(value).data
  if (!answer) return
  const { locale, defaultLocale, fieldData } = context
  const format = availableAddresses(props, fieldData).find(option => option.country === answer.country)
  const countryLabel = /^[A-Z]{2}$/u.test(answer.country)
    ? new Intl.DisplayNames([formattingLocale(locale), 'en'], { type: 'region' }).of(answer.country) ?? answer.country
    : answer.country
  return formatAddress(answer, { format, countryLabel, locale, defaultLocale, useAddressOptions: props.useAddressOptions })
}
