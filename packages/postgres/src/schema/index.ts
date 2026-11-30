import * as identity from './identity.js'
import * as plugins from './plugins.js'
import * as operations from './operations.js'

export * from './identity.js'
export * from './plugins.js'
export * from './operations.js'

export const phaseOneTables = { ...identity, ...plugins, ...operations }
