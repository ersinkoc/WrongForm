import { dateFunctions } from './date.js'
import { fileFunctions } from './file.js'
import { labelFunction } from './label.js'
import { listFunctions } from './list.js'
import { logicFunctions } from './logic.js'
import { mathFunctions } from './math.js'
import { moneyFunctions } from './money.js'
import { textFunctions } from './text.js'

export const standardFunctions = Object.freeze([
  ...logicFunctions, ...mathFunctions, ...listFunctions, ...dateFunctions, ...textFunctions, ...moneyFunctions,
  ...fileFunctions, labelFunction,
])

export type { ExprArgumentScope, ExprCallContext, ExprFunctionDef, ExprRecord, ExprValue } from './types.js'
