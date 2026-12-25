import { defineServer } from '@wrongform/plugin-sdk'
import { formatComputedDisplay } from './computed-format.js'
import { printAddress } from './print/address.js'
import { printDate, printDateRange, printDateTime } from './print/calendar.js'
import { printCheckboxes } from './print/checkboxes.js'
import { printCommentedChoice } from './print/commented-choice.js'
import { printMatrix } from './print/matrix.js'
import { printMatrixCells, printMatrixDual } from './print/matrix-cells.js'
import { printMoney } from './print/money.js'
import { printInputRows } from './print/multiple-input.js'
import { printRanking } from './print/ranking.js'
import { printScore } from './print/score.js'
import { languageName } from './session-info-format.js'
import { registerCoreFields } from './register.js'
import { addressField } from './types/address.js'
import { checkboxesField } from './types/checkboxes.js'
import { checkboxesCommentField, radioCommentField } from './types/commented-choice.js'
import { computedField } from './types/computed.js'
import { dateField } from './types/date.js'
import { dateRangeField } from './types/daterange.js'
import { dateTimeField } from './types/datetime.js'
import { matrixDualField, matrixNumberField, matrixTextField } from './types/matrix-cells.js'
import { matrixField } from './types/matrix.js'
import { moneyField } from './types/money.js'
import { multipleNumberField, multipleTextField } from './types/multiple-input.js'
import { rankingField } from './types/ranking.js'
import { scoreField } from './types/score.js'
import { languageField } from './types/session-info.js'

export default defineServer(ctx => registerCoreFields(ctx, {
  address: { ...addressField, fieldPrint: printAddress },
  checkboxes: { ...checkboxesField, fieldPrint: printCheckboxes },
  checkboxesComment: { ...checkboxesCommentField, fieldPrint: printCommentedChoice },
  radioComment: { ...radioCommentField, fieldPrint: printCommentedChoice },
  computed: { ...computedField, fieldPrint: (value, { display }, { locale }) => formatComputedDisplay(value, display, locale) },
  language: { ...languageField, fieldPrint: (value, _props, { locale }) => value && languageName(value, locale) },
  date: { ...dateField, fieldPrint: (value, _props, { locale }) => printDate(value, locale) },
  dateRange: { ...dateRangeField, fieldPrint: (value, _props, { locale }) => printDateRange(value, locale) },
  dateTime: { ...dateTimeField, fieldPrint: (value, props, { locale }) => printDateTime(value, props, locale) },
  score: { ...scoreField, fieldPrint: printScore },
  ranking: { ...rankingField, fieldPrint: printRanking },
  multipleNumber: { ...multipleNumberField, fieldPrint: printInputRows },
  multipleText: { ...multipleTextField, fieldPrint: printInputRows },
  matrixDual: { ...matrixDualField, fieldPrint: printMatrixDual },
  matrixNumber: { ...matrixNumberField, fieldPrint: printMatrixCells },
  matrixText: { ...matrixTextField, fieldPrint: printMatrixCells },
  matrix: { ...matrixField, fieldPrint: printMatrix },
  money: { ...moneyField, fieldPrint: (value, props, { locale }) => printMoney(value, props, locale) },
}))
