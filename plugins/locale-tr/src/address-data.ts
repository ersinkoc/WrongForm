import { v } from '@oxog/vld'
import { defineDataSource } from '@wrongform/plugin-sdk'
import { districtsByProvince, provinceOptions } from './province-options.js'

export const provinces = defineDataSource({
  name: 'provinces', paramsSchema: v.strictObject({}), static: true, cacheTtlSeconds: 86_400,
  async fetch(_, { signal }) {
    signal.throwIfAborted()
    return provinceOptions
  },
})

export const districts = defineDataSource({
  name: 'districts', paramsSchema: v.strictObject({
    province: v.string().refine(code => Object.hasOwn(districtsByProvince, code), 'Choose a Turkish province code.'),
  }), static: true, cacheTtlSeconds: 86_400,
  async fetch({ province }, { signal }) {
    signal.throwIfAborted()
    return Object.hasOwn(districtsByProvince, province) ? districtsByProvince[province] ?? [] : []
  },
})
