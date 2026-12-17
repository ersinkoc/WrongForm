import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Input } from '@wrongform/ui'
import { useState } from 'react'
import { registerIsikukood } from './contributions.js'
import type { IsikukoodProps } from './contributions.js'
import { registerEstonianLocales } from './locales.js'

function IsikukoodInput(field: FieldRendererProps<IsikukoodProps, string>) {
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  return <Input {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    type="text" inputMode="numeric" autoComplete="off" maxLength={32} placeholder={field.placeholder}
    disabled={!field.state.enabled} readOnly={!editable} value={(editable ? draft : null) ?? field.value ?? ''}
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
  registerIsikukood(ctx)
  registerEstonianLocales(ctx.locales)
  ctx.fields.registerRenderer('isikukood', IsikukoodInput)
})
