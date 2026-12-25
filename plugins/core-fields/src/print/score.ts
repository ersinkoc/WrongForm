import type { FieldPrintContext } from '@wrongform/plugin-sdk/client'
import { scoreLabel, scoreText, scoreThreshold } from '../types/score.js'
import type { ScoreProps } from '../types/score.js'

export function printScore(value: number | undefined, { thresholds }: ScoreProps, { locale, defaultLocale }: FieldPrintContext): string | undefined {
  if (value === undefined) return
  const reached = scoreThreshold(value, thresholds)
  const result = [scoreText(value, locale), scoreLabel(reached?.label, locale, defaultLocale)].filter(Boolean).join(' · ')
  return [result, scoreLabel(reached?.feedback, locale, defaultLocale)].filter(Boolean).join('\n')
}
