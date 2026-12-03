import type { Option } from '@wrongform/plugin-sdk/client'
import geography from './provinces.json' with { type: 'json' }

const collator = new Intl.Collator('tr')
export const provinceOptions: readonly Option[] = geography.toSorted((a, b) => collator.compare(a.name, b.name))
  .map(({ code, name }) => ({ value: code, label: { tr: name } }))
export const districtsByProvince: Readonly<Record<string, readonly Option[]>> = Object.fromEntries(geography.map(({ code, districts }) => [code,
  Object.entries(districts).sort(([, a], [, b]) => collator.compare(a, b))
    .map(([key, name]) => ({ value: `${code}-${key}`, label: { tr: name } })),
]))
