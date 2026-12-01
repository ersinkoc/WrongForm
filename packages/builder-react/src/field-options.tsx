import type { BuilderProperty, Node, NodeDefinition, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, Checkbox, Field, Input, Select, Switch } from '@wrongform/ui'
import { useId, useState } from 'react'

type Translate = FormViewProps['t']
type PropertyValue = string | number | boolean | string[]
type Edit = string | boolean | string[]

function optionLabel(field: BuilderProperty, t: Translate) {
  if (field.title) return field.title
  const key = `builder.property.${field.name}`
  const translated = t(key)
  if (translated !== key) return translated
  return field.name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_-]+/gu, ' ').replace(/^./u, letter => letter.toUpperCase())
}

function initialValue(field: BuilderProperty, props: Node['props']): Edit {
  const stored = Object.hasOwn(props, field.name) ? props[field.name] : undefined
  const value = stored ?? (field.required ? field.defaultValue : undefined)
  if (field.kind === 'enumList') return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
  if (field.kind === 'boolean') return typeof value === 'boolean' ? value : ''
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function readOption(field: BuilderProperty, input: Edit): PropertyValue | undefined {
  if (field.kind === 'enumList') {
    if (!Array.isArray(input) || input.length < (field.minItems ?? 0) || input.length > (field.maxItems ?? Infinity)
      || input.some(item => !field.options?.includes(item))) return undefined
    return input
  }
  if (field.kind === 'boolean') return typeof input === 'boolean' ? input : undefined
  if (typeof input !== 'string' || !input.length && !field.required) return undefined
  if (field.kind === 'enum') return field.options?.includes(input) ? input : undefined
  if (field.kind === 'string') return input
  if (!input.trim()) return undefined
  const value = Number(input)
  return Number.isFinite(value) && (field.kind !== 'integer' || Number.isInteger(value)) ? value : undefined
}

function choiceLabel(item: string, t: Translate) {
  const key = `builder.option.${item}`
  const translated = t(key)
  return translated === key ? item : translated
}

function EnumListControl({ field, value, change, t }: {
  readonly field: BuilderProperty
  readonly value: string[]
  readonly change: (value: string[]) => void
  readonly t: Translate
}) {
  const group = useId()
  return <fieldset className="grid min-w-0 gap-2 border-0 p-0" aria-describedby={field.description ? `${group}-description` : undefined}>
    <legend className="mb-1 text-sm font-medium">{optionLabel(field, t)}</legend>
    {field.description && <p id={`${group}-description`} className="text-sm text-(--wf-color-muted)">{field.description}</p>}
    {field.options?.map((item, index) => {
      const id = `${group}-${index}`
      return <div key={item} className="flex items-center gap-2 text-sm">
        <Checkbox id={id} checked={value.includes(item)} onCheckedChange={checked => {
          change(checked === true ? [...value, item] : value.filter(selected => selected !== item))
        }} />
        <label htmlFor={id}>{choiceLabel(item, t)}</label>
      </div>
    })}
  </fieldset>
}

function PropertyControl({ field, value, change, t }: {
  readonly field: BuilderProperty
  readonly value: Edit
  readonly change: (value: Edit) => void
  readonly t: Translate
}) {
  if (field.kind === 'enumList') return <EnumListControl field={field} value={Array.isArray(value) ? value : []} change={change} t={t} />
  return <Field label={optionLabel(field, t)} required={field.required && field.kind !== 'boolean'}
    {...(field.description && { description: field.description })}>
    {control => {
      if (field.kind === 'boolean') {
        return field.required ? <Switch {...control} checked={value === true} onCheckedChange={change} />
          : <Select value={String(value) || 'default'} triggerProps={control} options={[
            { value: 'default', label: t('builder.optionDefault') },
            { value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') },
          ]} onValueChange={item => change(item === 'default' ? '' : item === 'true')} />
      }
      if (field.kind === 'enum') {
        const values = field.options ?? []
        const choices = values.map((item, index) => ({ value: String(index), label: choiceLabel(item, t) }))
        if (!field.required) choices.unshift({ value: 'default', label: t('builder.optionDefault') })
        const index = typeof value === 'string' ? values.indexOf(value) : -1
        return <Select value={index >= 0 ? String(index) : field.required ? '' : 'default'} triggerProps={control}
          options={choices} onValueChange={item => change(values[Number(item)] ?? '')} />
      }
      const numeric = field.kind === 'integer' || field.kind === 'number'
      return <Input {...control} value={String(value)} type={numeric ? 'number' : 'text'}
        {...(numeric ? { step: field.kind === 'integer' ? 1 : 'any', min: field.minimum, max: field.maximum }
          : { minLength: field.minLength, maxLength: field.maxLength })} onChange={event => change(event.currentTarget.value)} />
    }}
  </Field>
}

function sameValue(previous: unknown, value: PropertyValue) {
  if (!Array.isArray(value)) return previous === value
  return Array.isArray(previous) && previous.length === value.length && value.every((item, index) => previous[index] === item)
}

export function FieldOptions({ node, properties, definition, save, t }: {
  readonly node: Node
  readonly properties: readonly BuilderProperty[]
  readonly definition: NodeDefinition
  readonly save: (ops: readonly Op[], label: string) => void
  readonly t: Translate
}) {
  const [values, setValues] = useState<Readonly<Record<string, Edit>>>({})
  const [error, setError] = useState<string | null>(null)
  return <form className="grid gap-3" noValidate onSubmit={event => {
    event.preventDefault()
    const next = new Map(Object.entries(node.props))
    let changed = false
    for (const field of properties) {
      if (!Object.hasOwn(values, field.name)) continue
      const input = values[field.name]!
      const value = readOption(field, input)
      if (value === undefined) {
        if (input !== '' || field.required) {
          setError(t('builder.invalidOption', { field: optionLabel(field, t) }))
          return
        }
        changed = next.delete(field.name) || changed
      } else if (!sameValue(next.get(field.name), value)) {
        next.set(field.name, value)
        changed = true
      }
    }
    const props = Object.fromEntries(next)
    const result = definition.propsSchema.safeParse(props)
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? t('builder.invalidOptions'))
      return
    }
    if (changed) save([{ kind: 'node.set', nodeId: node.id, path: ['props'], value: props }], t('builder.applyOptions'))
    setValues({})
    setError(null)
  }}>
    {properties.map(field => <PropertyControl key={field.name} field={field} t={t}
      value={Object.hasOwn(values, field.name) ? values[field.name]! : initialValue(field, node.props)}
      change={value => {
        setError(null)
        setValues(current => ({ ...current, [field.name]: value }))
      }} />)}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">{error}</p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={!Object.keys(values).length}>
      {t('builder.applyOptions')}
    </Button>
  </form>
}
