import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { HeartIcon, RadioGroup, StarIcon } from '@wrongform/ui'
import { NumberControl } from './number-control.js'
import type { RatingProps } from './types/rating.js'
import type { ScaleProps } from './types/scale.js'

const glyphs = { star: ' ★', heart: ' ♥', number: '' } as const
const icons = { star: StarIcon, heart: HeartIcon, number: undefined } as const

function ScoreOptions({ field, min, max, icon = 'number' }: {
  readonly field: FieldRendererProps<unknown, number>
  readonly min: number
  readonly max: number
  readonly icon?: RatingProps['icon']
}) {
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const Icon = icons[icon]
  const options = Array.from({ length: max - min + 1 }, (_value, index) => {
    const value = String(min + index)
    return { value, label: value + glyphs[icon] }
  })
  return <RadioGroup {...field.control} appearance={Icon ? 'icons' : 'buttons'} id={field.ids.input} aria-labelledby={field.ids.label}
    options={options} disabled={!editable} value={field.value === null ? '' : String(field.value)}
    {...(Icon && { renderLabel: ({ value }: { readonly value: string }) => {
      const filled = field.value !== null && Number(value) <= field.value
      return <Icon width={22} height={22} fill={filled ? 'currentColor' : 'none'} data-score-filled={filled || undefined} />
    } })}
    onValueChange={value => { if (editable) field.onChange(Number(value)) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} />
}

export function RatingControl(field: FieldRendererProps<RatingProps, number>) {
  return <ScoreOptions field={field} min={1} max={field.props.max} icon={field.props.icon} />
}

function translated(text: Readonly<Record<string, string>> | undefined, locale: string) {
  if (!text) return undefined
  return (Object.hasOwn(text, locale) ? text[locale] : undefined) ?? text.en ?? Object.values(text)[0]
}

export function ScaleControl(field: FieldRendererProps<ScaleProps, number>) {
  const { min, max, minLabel, maxLabel } = field.props
  const lower = translated(minLabel, field.locale)
  const upper = translated(maxLabel, field.locale)
  const lowerId = lower ? `${field.ids.input}-minimum` : undefined
  const upperId = upper ? `${field.ids.input}-maximum` : undefined
  const description = [field.control?.['aria-describedby'], lowerId, upperId].filter(Boolean).join(' ')
  const control = {
    required: field.state.required, ...field.control, ...(description && { 'aria-describedby': description }),
  }
  return <div style={{ display: 'grid', gap: 'var(--wf-space-2)' }}>
    {max - min > 20
      ? <NumberControl {...field} control={control} props={{ min, max, step: 1, decimals: 0, thousandsSeparator: false }} />
      : <ScoreOptions field={{ ...field, control }} min={min} max={max} />}
    {(lower || upper) && <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--wf-space-2)', color: 'var(--wf-color-muted)' }}>
      {lower && <span id={lowerId}>{lower}</span>}
      {upper && <span id={upperId} style={{ marginInlineStart: 'auto', textAlign: 'end' }}>{upper}</span>}
    </div>}
  </div>
}
