import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Input } from '@wrongform/ui'
import { useState } from 'react'
import { registerFields } from './contributions.js'
import type { Props } from './contributions.js'
import { registerGermanLocales } from './locales.js'

function GermanTextInput(field: FieldRendererProps<Props, string>) {
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const inputMode = field.node.type === 'locale-de/ust-idnr' ? 'text' : 'numeric'
  return <Input {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    type="text" inputMode={inputMode} autoComplete={field.node.type === 'locale-de/plz' ? 'postal-code' : 'off'}
    maxLength={32} placeholder={field.placeholder} disabled={!field.state.enabled} readOnly={!editable}
    value={(editable ? draft : null) ?? field.value ?? ''}
    onChange={event => {
      if (!editable) return
      const value = event.currentTarget.value
      setDraft(value)
      field.onChange(value)
    }} onBlur={() => {
      setDraft(null)
      if (editable) field.onBlur()
    }} />
}

export default defineRuntime(ctx => {
  registerFields(ctx.fields)
  registerGermanLocales(ctx.locales)
  ctx.fields.registerRenderer('steuer-id', GermanTextInput)
  ctx.fields.registerRenderer('ust-idnr', GermanTextInput)
  ctx.fields.registerRenderer('plz', GermanTextInput)
})
