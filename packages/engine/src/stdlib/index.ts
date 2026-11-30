import { dateFunctions } from './date.js'
import { listFunctions } from './list.js'
import { logicFunctions } from './logic.js'
import { mathFunctions } from './math.js'

export const standardFunctions = Object.freeze([
  ...logicFunctions, ...mathFunctions, ...listFunctions, ...dateFunctions,
])

export type { ExprArgumentScope, ExprCallContext, ExprFunctionDef, ExprRecord, ExprValue } from './types.js'
