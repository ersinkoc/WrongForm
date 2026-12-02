import type { LocaleRegistry, PhoneMetaDef } from '@wrongform/plugin-sdk/client'

const nanp = { callingCode: '+1', nationalPattern: '[2-9][0-9]{2}[2-9][0-9]{6}', nationalPrefix: '1' } as const
const phones: readonly PhoneMetaDef[] = [
  { ...nanp, country: 'CA', example: '(416) 555-0146' },
  { ...nanp, country: 'US', example: '(202) 555-0146' },
  { country: 'TR', callingCode: '+90', nationalPrefix: '0', nationalPattern: '[1-9][0-9]{9}', example: '5XX XXX XX XX' },
]

export function registerPhones(locales: Pick<LocaleRegistry, 'registerPhoneMeta'>): void {
  for (const phone of phones) locales.registerPhoneMeta(phone)
}
