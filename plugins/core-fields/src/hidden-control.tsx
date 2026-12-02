import type { FieldRendererProps, Value } from '@wrongform/plugin-sdk/client'
import type { HiddenProps } from './types/hidden.js'

export function HiddenControl({ mode, props, t }: FieldRendererProps<HiddenProps, Value>) {
  if (mode !== 'design') return null
  return <div className="min-w-0 rounded-lg border border-dashed border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 text-sm text-(--wf-color-muted)">
    {t(props.source === 'expr' ? 'form.hiddenExpressionSource' : props.source === 'prefill' ? 'form.hiddenPrefillSource' : 'form.hiddenUrlSource',
      { param: props.param ?? '' })}
  </div>
}
