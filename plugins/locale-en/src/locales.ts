import type { LocaleRegistry } from '@wrongform/plugin-sdk/client'
import { registerAddresses } from './addresses.js'
import { registerPhones } from './phones.js'

export function registerEnglishLocales(locales: LocaleRegistry) {
  registerPhones(locales)
  registerAddresses(locales)
  locales.registerMessages('en', {
    'form.addressCountry': 'Country or territory',
    'form.chooseAddressCountry': 'Choose a country or territory',
    'form.addressUnavailable': 'Address options are unavailable for this field.',
  })
}
