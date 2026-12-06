import { parseExpression } from '@wrongform/plugin-sdk/client'
import type { ChoiceOption } from '@wrongform/ui'
import type { SettingsText } from './settings-controls.js'

export interface TextSelection {
  readonly start: number
  readonly end: number
}

export function insertVariable(text: string, expression: string, selection?: TextSelection) {
  const { start = text.length, end = start } = selection ?? {}
  const placeholder = `{{ ${expression} }}`
  return { text: text.slice(0, start) + placeholder + text.slice(end), caret: start + placeholder.length }
}

export function printVariables(fields: readonly ChoiceOption[], inRepeat: boolean, inBand: boolean, copy: SettingsText): ChoiceOption[] {
  const options = fields.map(field => ({ ...field, value: inRepeat ? '$item.' + field.value : field.value }))
  const bindings = options.filter(field => {
    const parsed = parseExpression(field.value)
    return parsed.success && (parsed.data.kind === 'ref' || parsed.data.kind === 'member')
  })
  return [
    ...bindings,
    { value: '$submission.number', label: copy.submissionNumber },
    { value: '$submission.status', label: copy.submissionStatus },
    { value: '$submission.createdAt', label: copy.submissionDate },
    { value: '$form.title', label: copy.formTitle },
    ...(inBand ? [{ value: '$page', label: copy.page }, { value: '$pages', label: copy.pages }] : []),
  ]
}
