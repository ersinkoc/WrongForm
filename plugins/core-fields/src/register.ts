import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'
import { numberField } from './types/number.js'
import { textField } from './types/text.js'
import { textareaField } from './types/textarea.js'

export function registerCoreFields({ fields }: Pick<FormContributionRegistries, 'fields'>) {
  fields.register(textField)
  fields.register(textareaField)
  fields.register(numberField)
}
