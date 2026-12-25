import type { FieldRendererProps, Value } from '@wrongform/plugin-sdk/client'
import { formatComputedDisplay } from './computed-format.js'
import type { HiddenProps } from './types/hidden.js'

export function HiddenControl({ ids, control, value, locale, mode, props, t }: FieldRendererProps<HiddenProps, Value>) {
  if (mode === 'fill') return null
  if (mode === 'readonly') {
    const text = typeof value === 'object' && value !== null ? JSON.stringify(value) : value === null ? '—' : String(value)
    return <output {...control} id={ids.input} aria-labelledby={ids.label} className="block px-3 py-2 [overflow-wrap:anywhere]">
      {formatComputedDisplay(value, 'number', locale) ?? formatComputedDisplay(value, 'money', locale) ?? text}</output>
  }
  return <div className="min-w-0 rounded-lg border border-dashed border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 text-sm text-(--wf-color-muted)">
    {t(props.source === 'expr' ? 'form.hiddenExpressionSource' : props.source === 'prefill' ? 'form.hiddenPrefillSource' : 'form.hiddenUrlSource',
      { param: props.param ?? '' })}
  </div>
}
