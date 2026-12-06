import { defineServer } from '@wrongform/plugin-sdk'
import { printMatrix } from './print/matrix.js'
import { registerCoreFields } from './register.js'
import { matrixField } from './types/matrix.js'

export default defineServer(ctx => registerCoreFields(ctx, { ...matrixField, fieldPrint: printMatrix }))
