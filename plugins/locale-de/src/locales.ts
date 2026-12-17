import type { AddressFormatDef, LocaleRegistry, PhoneMetaDef } from '@wrongform/plugin-sdk/client'
import { postalCodePattern } from './identifiers.js'

export const address: AddressFormatDef = {
  country: 'DE',
  fields: [
    { key: 'line2', label: { en: 'Additional address details', de: 'Adresszusatz' }, required: false },
    { key: 'line1', label: { en: 'Street and house number or P.O. box', de: 'Straße und Hausnummer oder Postfach' }, required: true },
    { key: 'postalCode', label: { en: 'Postal code', de: 'Postleitzahl' }, required: true, pattern: postalCodePattern },
    { key: 'city', label: { en: 'City or locality', de: 'Ort' }, required: true },
  ],
  printTemplate: '{line2}\n{line1}\n{postalCode} {city}',
}

/*! @license German phone metadata derived from libphonenumber v9.0.44.
 * Copyright (C) 2009 The Libphonenumber Authors. Apache License 2.0.
 * See THIRD-PARTY-NOTICES.md and LICENSE-libphonenumber in this package.
 */
export const phone: PhoneMetaDef = {
  country: 'DE', callingCode: '+49', nationalPrefix: '0', example: '15123456789',
  nationalPattern: '[2579]\\d{5,14}|49(?:[34]0|69|8\\d)\\d\\d?|49(?:37|49|60|7[089]|9\\d)\\d{1,3}|49(?:2[024-9]|3[2-689]|7[1-7])\\d{1,8}|(?:1|[368]\\d|4[0-8])\\d{3,13}|49(?:[015]\\d|2[13]|31|[46][1-8])\\d{1,9}',
}

export function registerGermanLocales(locales: LocaleRegistry) {
  locales.registerAddressFormat(address)
  locales.registerPhoneMeta(phone)
  locales.registerMessages('en', {
    'form.addressCountry': 'Country or territory',
    'form.chooseAddressCountry': 'Choose a country or territory',
    'form.addressUnavailable': 'Address options are unavailable for this field.',
  })
  locales.registerMessages('de', {
    'form.addressCountry': 'Land oder Gebiet',
    'form.chooseAddressCountry': 'Land oder Gebiet auswählen',
    'form.addressUnavailable': 'Für dieses Feld sind keine Adressoptionen verfügbar.',
  })
}
