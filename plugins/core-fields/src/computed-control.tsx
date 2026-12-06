import type { FieldRendererProps, Value } from '@wrongform/plugin-sdk/client'
import { formatComputedDisplay } from './computed-format.js'
import type { ComputedProps } from './types/computed.js'

function resultText(value: Value | null, display: ComputedProps['display'], locale: string) {
  const formatted = formatComputedDisplay(value, display, locale)
  if (formatted !== undefined) return formatted
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return '—'
}

export function ComputedControl({ ids, control, value, locale, mode, props, t }: FieldRendererProps<ComputedProps, Value>) {
  const result = mode === 'design' && props.display === 'hidden'
    ? t('builder.option.hidden') : resultText(value, props.display, locale)
  return <output {...control} id={ids.input} aria-labelledby={ids.label}
    className="block rounded-lg border border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 font-medium tabular-nums [overflow-wrap:anywhere]">
    {result}
  </output>
}
