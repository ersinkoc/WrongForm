import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { scoreLabel, scoreText, scoreThreshold } from './types/score.js'
import type { ScoreProps } from './types/score.js'

export function ScoreControl({ ids, control, value, locale, defaultLocale = 'en', mode, props, t }: FieldRendererProps<ScoreProps, number>) {
  const reached = mode === 'design' ? undefined : scoreThreshold(value, props.thresholds)
  const feedback = scoreLabel(reached?.feedback, locale, defaultLocale)
  return <output {...control} id={ids.input} aria-labelledby={ids.label}
    className="grid gap-1 rounded-lg border border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 [overflow-wrap:anywhere]">
    {mode === 'design' ? t(props.display === 'form' ? 'form.scoreShown' : props.display === 'receipt' ? 'form.scoreAfterSubmit' : 'form.scoreHidden') : <>
      <span className="font-medium tabular-nums">{value === null ? '—' : scoreText(value, locale)}
        {reached && ` · ${scoreLabel(reached.label, locale, defaultLocale)}`}</span>
      {feedback && <span className="text-sm whitespace-pre-wrap text-(--wf-color-muted)">{feedback}</span>}
    </>}
  </output>
}
