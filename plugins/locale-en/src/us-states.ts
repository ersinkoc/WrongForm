import { v } from '@oxog/vld'
import { defineDataSource } from '@wrongform/plugin-sdk'
import { usStateOptions } from './us-state-options.js'

export const usStates = defineDataSource({
  name: 'us-states', paramsSchema: v.strictObject({}), static: true, cacheTtlSeconds: 86_400,
  async fetch(_, { signal }) {
    signal.throwIfAborted()
    return usStateOptions
  },
})
