import type { AddressFormatDef, LocaleRegistry, PhoneMetaDef } from '@wrongform/plugin-sdk/client'

export const address: AddressFormatDef = {
  country: 'EE',
  fields: [
    { key: 'line1', label: { en: 'Street, house and apartment or farm name', et: 'Tänav, maja ja korter või talu nimi' }, required: true },
    { key: 'line2', label: { en: 'Additional address details', et: 'Aadressi täpsustus' }, required: false },
    { key: 'postalCode', label: { en: 'Postal code', et: 'Sihtnumber' }, required: true, pattern: '^[0-9]{5}$' },
    { key: 'city', label: { en: 'City or locality', et: 'Linn või asula' }, required: true },
    { key: 'region', label: { en: 'County', et: 'Maakond' }, required: false },
  ],
  printTemplate: '{line1}\n{line2}\n{postalCode} {city}\n{region}',
}

/*! @license Estonian phone metadata derived from libphonenumber v9.0.44.
 * Copyright (C) 2009 The Libphonenumber Authors. Apache License 2.0.
 * See THIRD-PARTY-NOTICES.md and LICENSE-libphonenumber in this package.
 */
export const phone: PhoneMetaDef = {
  country: 'EE', callingCode: '+372', nationalPattern: '8\\d{9}|[4578]\\d{7}|(?:[3-8]\\d|90)\\d{5}', example: '51234567',
}

export function registerEstonianLocales(locales: LocaleRegistry) {
  locales.registerAddressFormat(address)
  locales.registerPhoneMeta(phone)
  locales.registerMessages('en', {
    'form.addressCountry': 'Country or territory',
    'form.chooseAddressCountry': 'Choose a country or territory',
    'form.addressUnavailable': 'Address options are unavailable for this field.',
  })
  locales.registerMessages('et', {
    'form.addressCountry': 'Riik või piirkond',
    'form.chooseAddressCountry': 'Vali riik või piirkond',
    'form.addressUnavailable': 'Selle välja aadressivalikud pole saadaval.',
  })
}
