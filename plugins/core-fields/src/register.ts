import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'
import { textField } from './types/text.js'
import { textareaField } from './types/textarea.js'

export function registerTextFields({ fields }: Pick<FormContributionRegistries, 'fields'>) {
  fields.register(textField)
  fields.register(textareaField)
}
