import { defineServer } from '@wrongform/plugin-sdk'
import { printDate, printDateRange } from './print/calendar.js'
import { printMatrix } from './print/matrix.js'
import { registerCoreFields } from './register.js'
import { dateField } from './types/date.js'
import { dateRangeField } from './types/daterange.js'
import { matrixField } from './types/matrix.js'

export default defineServer(ctx => registerCoreFields(ctx, {
  date: { ...dateField, fieldPrint: (value, _props, { locale }) => printDate(value, locale) },
  dateRange: { ...dateRangeField, fieldPrint: (value, _props, { locale }) => printDateRange(value, locale) },
  matrix: { ...matrixField, fieldPrint: printMatrix },
}))
