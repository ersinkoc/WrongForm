import { Field, Input, Select, Textarea } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'

type Value = string | number | boolean
type FieldKind = 'string' | 'number' | 'integer' | 'boolean'
interface ParameterField {
  readonly name: string
  readonly title: string
  readonly description?: string
  readonly required: boolean
  readonly kind: FieldKind
  readonly initial: string
  readonly choices?: readonly Value[]
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly maxLength?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function fieldKind(value: unknown): value is FieldKind {
  return value === 'string' || value === 'number' || value === 'integer' || value === 'boolean'
}

function scalar(value: unknown): value is Value {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
}

function numberBound(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function simpleParameterFields(schema: Readonly<Record<string, unknown>>) {
  if (schema.type !== 'object' || 'allOf' in schema || 'anyOf' in schema || 'oneOf' in schema || '$ref' in schema) return
  const { properties, required } = schema
  if (!isRecord(properties)) return schema.additionalProperties === false && !required ? [] : undefined
  const fields: ParameterField[] = []
  for (const [name, definition] of Object.entries(properties)) {
    if (!isRecord(definition) || !fieldKind(definition.type) || '$ref' in definition || 'const' in definition) return
    const { type: kind, title, description, default: fallback } = definition
    const choices: readonly Value[] | undefined = Array.isArray(definition.enum) && definition.enum.every(scalar)
      ? definition.enum : kind === 'boolean' ? [true, false] : undefined
    if (definition.enum !== undefined && !choices?.length) return
    const defaultIndex = choices && scalar(fallback) ? choices.indexOf(fallback) : -1
    const initial = choices ? defaultIndex >= 0 ? String(defaultIndex) : '' : scalar(fallback) ? String(fallback) : ''
    const minimum = numberBound(definition.minimum)
    const maximum = numberBound(definition.maximum)
    const minLength = numberBound(definition.minLength)
    const maxLength = numberBound(definition.maxLength)
    fields.push({
      name, kind, title: typeof title === 'string' ? title : name, initial,
      required: Array.isArray(required) && required.includes(name),
      ...(typeof description === 'string' && { description }),
      ...(choices && { choices }),
      ...(minimum !== undefined && { minimum }),
      ...(maximum !== undefined && { maximum }),
      ...(minLength !== undefined && { minLength }),
      ...(maxLength !== undefined && { maxLength }),
    })
  }
  return fields
}

function inputName(index: number) { return 'param-' + index }

export function readSimpleParameters(fields: readonly ParameterField[], data: FormData) {
  const values: [string, Value][] = []
  for (const [index, field] of fields.entries()) {
    const raw = data.get(inputName(index))
    if (typeof raw !== 'string' || (field.choices && (raw === '$omit' || raw === '')) || (raw === '' && !field.required)) continue
    const value = field.choices ? field.choices[Number(raw)] : field.kind === 'string' ? raw : Number(raw)
    if (scalar(value)) values.push([field.name, value])
  }
  return Object.fromEntries(values)
}

export function ActionParameters({ fields, disabled, jsonError }: {
  readonly fields: readonly ParameterField[] | undefined
  readonly disabled: boolean
  readonly jsonError: boolean
}) {
  const { t } = useMessages()
  if (!fields) return <Field label={t('inbox.pluginJson')} required error={jsonError ? t('inbox.pluginInvalidJson') : undefined}>
    {control => <Textarea {...control} name="json" rows={6} maxLength={30_000} disabled={disabled}
      spellCheck={false} defaultValue="{}" className="font-mono" />}
  </Field>

  return fields.map(({ name, title, description, required, choices, initial, kind, minimum, maximum, minLength, maxLength }, index) =>
    <Field key={name} label={title} description={description} required={required}>{control => choices
      ? <Select triggerProps={control} disabled={disabled} defaultValue={initial} name={inputName(index)} required={required}
        placeholder={t('inbox.pluginChooseOption')}
        options={[...(!required ? [{ value: '$omit', label: t('inbox.pluginOmit') }] : []), ...choices.map((value, position) => ({
          value: String(position), label: typeof value === 'boolean' ? t(value ? 'inbox.yes' : 'inbox.no') : String(value),
        }))]} />
      : <Input {...control} name={inputName(index)} disabled={disabled} defaultValue={initial}
        type={kind === 'string' ? 'text' : 'number'} required={required && (kind !== 'string' || (minLength ?? 0) > 0)}
        min={minimum} max={maximum} minLength={minLength} maxLength={maxLength} step={kind === 'integer' ? 1 : 'any'} />
    }</Field>,
  )
}
