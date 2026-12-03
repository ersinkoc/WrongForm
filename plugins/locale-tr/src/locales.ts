import type { AddressFormatDef, LocaleRegistry, PhoneMetaDef } from '@wrongform/plugin-sdk/client'
import { districtsByProvince, provinceOptions } from './province-options.js'

const address: AddressFormatDef = {
  country: 'TR',
  fields: [
    { key: 'neighborhood', label: { en: 'Neighborhood or village', tr: 'Mahalle veya köy' }, required: true },
    { key: 'line1', label: { en: 'Street address', tr: 'Cadde, sokak ve bina no' }, required: true },
    { key: 'line2', label: { en: 'Apartment or floor', tr: 'Daire, kat veya ek adres' }, required: false },
    { key: 'region', label: { en: 'Province', tr: 'İl' }, required: true, dataSource: 'locale-tr/provinces', choices: { kind: 'list', options: provinceOptions } },
    { key: 'city', label: { en: 'District', tr: 'İlçe' }, required: true, dataSource: 'locale-tr/districts',
      choices: { kind: 'dependent', parent: 'region', byValue: districtsByProvince } },
    { key: 'postalCode', label: { en: 'Postal code', tr: 'Posta kodu' }, required: true, pattern: '^[0-9]{5}$' },
  ],
  printTemplate: '{neighborhood}\n{line1}\n{line2}\n{postalCode} {city} / {region}',
}

const phone: PhoneMetaDef = {
  country: 'TR', callingCode: '+90', nationalPrefix: '0', nationalPattern: '[2-589][0-9]{9}', example: '5XX XXX XX XX',
}

export function registerTurkishLocales(locales: LocaleRegistry) {
  locales.registerAddressFormat(address)
  locales.registerPhoneMeta(phone)
  locales.registerMessages('en', {
    'form.addressCountry': 'Country or territory',
    'form.chooseAddressCountry': 'Choose a country or territory',
    'form.addressUnavailable': 'Address options are unavailable for this field.',
  })
  locales.registerMessages('tr', {
    'form.addressCountry': 'Ülke veya bölge',
    'form.chooseAddressCountry': 'Ülke veya bölge seç',
    'form.addressUnavailable': 'Bu alanın adres seçenekleri kullanılamıyor.',
  })
}
