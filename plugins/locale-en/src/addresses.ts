import type { AddressFormatDef, LocaleRegistry } from '@wrongform/plugin-sdk/client'
import { usStateOptions } from './us-state-options.js'

const line1 = { key: 'line1', label: { en: 'Street address', tr: 'Cadde, sokak ve bina no' }, required: true }
const line2 = { key: 'line2', label: { en: 'Apartment or suite', tr: 'Daire, kat veya ek adres' }, required: false }
const city = { key: 'city', label: { en: 'City', tr: 'Şehir' }, required: true }
const region = { key: 'region', label: { en: 'Region', tr: 'Bölge' }, required: false }
const postalCode = { key: 'postalCode', label: { en: 'Postal code', tr: 'Posta kodu' }, required: false }
const formats: readonly AddressFormatDef[] = [
  { country: 'TR', fields: [
    { key: 'neighborhood', label: { en: 'Neighborhood or village', tr: 'Mahalle veya köy' }, required: true },
    line1,
    line2,
    { key: 'city', label: { en: 'District', tr: 'İlçe' }, required: true },
    { key: 'region', label: { en: 'Province', tr: 'İl' }, required: true },
    { key: 'postalCode', label: { en: 'Postal code', tr: 'Posta kodu' }, required: true, pattern: '^[0-9]{5}$' },
  ], printTemplate: '{neighborhood}\n{line1}\n{line2}\n{postalCode} {city} / {region}' },
  { country: 'US', fields: [
    line1,
    line2,
    city,
    { key: 'region', label: { en: 'State', tr: 'Eyalet' }, required: true, dataSource: 'locale-en/us-states', choices: { kind: 'list', options: usStateOptions } },
    { key: 'postalCode', label: { en: 'ZIP code', tr: 'ZIP kodu' }, required: true, pattern: '^[0-9]{5}$|^[0-9]{5}-[0-9]{4}$' },
  ], printTemplate: '{line1}\n{line2}\n{city}, {region} {postalCode}' },
  { country: 'CA', fields: [line1, line2, city,
    { ...region, label: { en: 'Province or territory', tr: 'Eyalet veya bölge' }, required: true },
    { ...postalCode, required: true, pattern: '^[A-Za-z][0-9][A-Za-z] ?[0-9][A-Za-z][0-9]$' },
  ], printTemplate: '{line1}\n{line2}\n{city}, {region} {postalCode}' },
  { country: 'ZZ', fields: [line1, line2, city, region, postalCode], printTemplate: '{line1}\n{line2}\n{postalCode} {city}\n{region}' },
]

export function registerAddresses(locales: Pick<LocaleRegistry, 'registerAddressFormat'>) {
  for (const format of formats) locales.registerAddressFormat(format)
}
