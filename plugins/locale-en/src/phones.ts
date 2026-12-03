import type { LocaleRegistry, PhoneMetaDef } from '@wrongform/plugin-sdk/client'
import { internationalPhones } from './international-phones.js'

const nanp = { callingCode: '+1', nationalPattern: '[2-9][0-9]{2}[2-9][0-9]{6}', nationalPrefix: '1' } as const
const nanpAreas = {
  AG: ['268'], AI: ['264'], AS: ['684'], BB: ['246'], BM: ['441'], BS: ['242'], DM: ['767'], DO: ['809', '829', '849'],
  GD: ['473'], GU: ['671'], JM: ['876', '658'], KN: ['869'], KY: ['345'], LC: ['758'], MP: ['670'], MS: ['664'],
  PR: ['787', '939'], SX: ['721'], TC: ['649'], TT: ['868'], VC: ['784'], VG: ['284'], VI: ['340'],
} as const
const regionalNanpPlans: readonly PhoneMetaDef[] = Object.entries(nanpAreas).map(([country, areas]) => ({
  ...nanp,
  country,
  nationalPattern: `(?:${areas.join('|')})[2-9][0-9]{6}`,
  example: `(${areas[0]}) 555-0146`,
}))
const phones: readonly PhoneMetaDef[] = [
  { ...nanp, country: 'CA', example: '(416) 555-0146' },
  { ...nanp, country: 'US', example: '(202) 555-0146' },
  ...regionalNanpPlans,
  ...internationalPhones,
  { country: 'TR', callingCode: '+90', nationalPrefix: '0', nationalPattern: '[1-9][0-9]{9}', example: '5XX XXX XX XX' },
]

export function registerPhones(locales: Pick<LocaleRegistry, 'registerPhoneMeta'>): void {
  for (const phone of phones) locales.registerPhoneMeta(phone)
}
