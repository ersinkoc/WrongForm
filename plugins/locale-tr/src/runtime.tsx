import { useState } from 'react'
import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Input } from '@wrongform/ui'
import { registerIdentifiers } from './contributions.js'
import type { IdentifierProps } from './contributions.js'
import { registerTurkishLocales } from './locales.js'

function IdentifierInput({ field, length }: { readonly field: FieldRendererProps<IdentifierProps, string>; readonly length: number }) {
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  return <Input {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    type="text" inputMode="numeric" autoComplete="off" maxLength={length} placeholder={field.placeholder}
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
  registerIdentifiers(ctx)
  registerTurkishLocales(ctx.locales)
  ctx.fields.registerRenderer('tckn', (field: FieldRendererProps<IdentifierProps, string>) => <IdentifierInput field={field} length={11} />)
  ctx.fields.registerRenderer('vkn', (field: FieldRendererProps<IdentifierProps, string>) => <IdentifierInput field={field} length={10} />)
})
