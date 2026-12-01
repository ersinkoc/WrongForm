import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps, RuntimeContext } from '@wrongform/plugin-sdk/client'
import { helloField } from './field.js'
import type { HelloProps } from './field.js'
import { helloGreet } from './greet.js'

function HelloInput({ props, value, state, mode, ids, control, onChange, onBlur }: FieldRendererProps<HelloProps, string>) {
  return (
    <input {...control} id={ids.input} aria-labelledby={ids.label} placeholder={props.placeholder} value={value ?? ''}
      disabled={!state.enabled} readOnly={state.readonly || mode !== 'fill'}
      onChange={event => onChange(event.currentTarget.value)} onBlur={onBlur} />
  )
}

export default defineRuntime((ctx: Pick<RuntimeContext, 'fields' | 'functions'>) => {
  ctx.fields.register(helloField)
  ctx.fields.registerRenderer(helloField.name, HelloInput)
  ctx.functions.register(helloGreet)
})
