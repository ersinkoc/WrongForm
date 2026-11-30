import { defineFunction } from './types.js'

export const labelFunction = defineFunction('label', {
  params: [{ type: 'unknown' }], returns: 'string', fieldArgs: [0],
}, (_, context) => context.label?.(0) ?? null, { lazy: [0] })
