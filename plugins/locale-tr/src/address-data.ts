import { v } from '@oxog/vld'
import { defineDataSource } from '@wrongform/plugin-sdk'
import type { Option } from '@wrongform/plugin-sdk'
import geography from './provinces.json' with { type: 'json' }

const collator = new Intl.Collator('tr')
const provinceOptions: readonly Option[] = geography.toSorted((a, b) => collator.compare(a.name, b.name))
  .map(({ code, name }) => ({ value: code, label: { tr: name } }))
const districtsByProvince = new Map(geography.map(({ code, districts }) => [code,
  Object.entries(districts).sort(([, a], [, b]) => collator.compare(a, b))
    .map(([key, name]) => ({ value: `${code}-${key}`, label: { tr: name } })),
]))

export const provinces = defineDataSource({
  name: 'provinces', paramsSchema: v.strictObject({}), static: true, cacheTtlSeconds: 86_400,
  async fetch(_, { signal }) {
    signal.throwIfAborted()
    return provinceOptions
  },
})

export const districts = defineDataSource({
  name: 'districts', paramsSchema: v.strictObject({
    province: v.string().refine(code => districtsByProvince.has(code), 'Choose a Turkish province code.'),
  }), static: true, cacheTtlSeconds: 86_400,
  async fetch({ province }, { signal }) {
    signal.throwIfAborted()
    return districtsByProvince.get(province) ?? []
  },
})
