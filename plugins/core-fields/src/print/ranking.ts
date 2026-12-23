import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldPrintContext } from '@wrongform/plugin-sdk/client'
import type { RankingProps } from '../types/ranking.js'

export function printRanking(value: readonly string[] | undefined, { options }: RankingProps,
  { locale, defaultLocale }: FieldPrintContext): string | undefined {
  if (!Array.isArray(value) || !value.length) return
  return value.map((key: string, index) => {
    const option = options.find(candidate => candidate.value === key)
    return `${index + 1}. ${option && resolveText(option.label, locale, defaultLocale) || key}`
  }).join('\n')
}
