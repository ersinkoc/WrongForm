import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'
import { addressField } from './types/address.js'
import { checkboxField } from './types/checkbox.js'
import { checkboxesField } from './types/checkboxes.js'
import { checkboxesCommentField, radioCommentField } from './types/commented-choice.js'
import { computedField } from './types/computed.js'
import { dateField } from './types/date.js'
import { dateRangeField } from './types/daterange.js'
import { dateTimeField } from './types/datetime.js'
import { drawingField } from './types/drawing.js'
import { emailField } from './types/email.js'
import { fileField } from './types/file.js'
import { hiddenField } from './types/hidden.js'
import { imageField } from './types/image.js'
import { locationField } from './types/location.js'
import { matrixDualField, matrixNumberField, matrixTextField } from './types/matrix-cells.js'
import { matrixField } from './types/matrix.js'
import { moneyField } from './types/money.js'
import { multipleNumberField, multipleTextField } from './types/multiple-input.js'
import { multiselectField } from './types/multiselect.js'
import { numberField } from './types/number.js'
import { phoneField } from './types/phone.js'
import { radioField } from './types/radio.js'
import { rankingField } from './types/ranking.js'
import { ratingField } from './types/rating.js'
import { repeatField } from './types/repeat.js'
import { richTextField } from './types/richtext.js'
import { deviceField, languageField } from './types/session-info.js'
import { sectionField } from './types/section.js'
import { scaleField } from './types/scale.js'
import { scoreField } from './types/score.js'
import { selectField } from './types/select.js'
import { signatureField } from './types/signature.js'
import { textField } from './types/text.js'
import { textareaField } from './types/textarea.js'
import { timeField } from './types/time.js'
import { toggleField } from './types/toggle.js'
import { urlField } from './types/url.js'

export function registerCoreFields({ fields }: Pick<FormContributionRegistries, 'fields'>,
  { address = addressField, checkboxes = checkboxesField, checkboxesComment = checkboxesCommentField,
    radioComment = radioCommentField, computed = computedField, language = languageField, matrix = matrixField,
    matrixDual = matrixDualField, matrixNumber = matrixNumberField, matrixText = matrixTextField, date = dateField,
    dateRange = dateRangeField, dateTime = dateTimeField, money = moneyField,
    multipleNumber = multipleNumberField, multipleText = multipleTextField, ranking = rankingField, score = scoreField }: {
    address?: typeof addressField
    checkboxes?: typeof checkboxesField
    checkboxesComment?: typeof checkboxesCommentField
    radioComment?: typeof radioCommentField
    computed?: typeof computedField
    language?: typeof languageField
    matrix?: typeof matrixField
    matrixDual?: typeof matrixDualField
    matrixNumber?: typeof matrixNumberField
    matrixText?: typeof matrixTextField
    date?: typeof dateField
    dateRange?: typeof dateRangeField
    dateTime?: typeof dateTimeField
    money?: typeof moneyField
    multipleNumber?: typeof multipleNumberField
    multipleText?: typeof multipleTextField
    ranking?: typeof rankingField
    score?: typeof scoreField
  } = {}) {
  fields.register(sectionField)
  fields.register(repeatField)
  fields.register(textField)
  fields.register(textareaField)
  fields.register(richTextField)
  fields.register(numberField)
  fields.register(multipleText)
  fields.register(multipleNumber)
  fields.register(computed)
  fields.register(score)
  fields.register(hiddenField)
  fields.register(language)
  fields.register(deviceField)
  fields.register(money)
  fields.register(ratingField)
  fields.register(radioField)
  fields.register(radioComment)
  fields.register(selectField)
  fields.register(checkboxes)
  fields.register(checkboxesComment)
  fields.register(multiselectField)
  fields.register(matrix)
  fields.register(matrixText)
  fields.register(matrixNumber)
  fields.register(matrixDual)
  fields.register(scaleField)
  fields.register(ranking)
  fields.register(timeField)
  fields.register(date)
  fields.register(dateTime)
  fields.register(dateRange)
  fields.register(emailField)
  fields.register(fileField)
  fields.register(imageField)
  fields.register(signatureField)
  fields.register(drawingField)
  fields.register(phoneField)
  fields.register(address)
  fields.register(locationField)
  fields.register(toggleField)
  fields.register(checkboxField)
  fields.register(urlField)
}
