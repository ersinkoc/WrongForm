import { resolveText } from '@wrongform/plugin-sdk/client'
import type { Text } from '@wrongform/plugin-sdk/client'
import { Field, Select, Textarea } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useRef } from 'react'
import { insertVariable } from './variables.js'
import type { TextSelection } from './variables.js'
import type { SettingsText } from './settings-controls.js'

export function VariableTextSetting({ value, locale, defaultLocale, change, copy, variables }: {
  readonly value: Text; readonly locale: string; readonly defaultLocale: string; readonly change: (value: Text) => void
  readonly variables: readonly ChoiceOption[]; readonly copy: SettingsText
}) {
  const text = resolveText(value, locale, defaultLocale)
  const selection = useRef<TextSelection | undefined>(undefined)
  const pendingCaret = useRef<number | undefined>(undefined)
  function update(text: string) { change({ ...value, [locale]: text }) }
  return <div className="grid gap-2">
    <Field label={copy.content}>{props => <Textarea {...props} rows={3} value={text}
      onChange={event => update(event.currentTarget.value)}
      onFocus={event => {
        if (pendingCaret.current === undefined) return
        const caret = pendingCaret.current
        pendingCaret.current = undefined
        event.currentTarget.setSelectionRange(caret, caret)
      }} onSelect={event => {
        const { selectionStart, selectionEnd } = event.currentTarget
        selection.current = { start: selectionStart, end: selectionEnd }
      }} />}</Field>
    <Field label={copy.variable}>{props => <Select triggerProps={props} value="" options={variables} placeholder={copy.select}
      onValueChange={expression => {
        const result = insertVariable(text, expression, selection.current)
        selection.current = { start: result.caret, end: result.caret }
        pendingCaret.current = result.caret
        update(result.text)
      }} />}</Field>
  </div>
}
