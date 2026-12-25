import { v } from '@oxog/vld'
import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef, Text } from '@wrongform/plugin-sdk/client'
import { defaultChoices, shuffleOptions, staticOptions } from './choice.js'
import { exportComponentLabel } from './export-label.js'

const shape = v.strictObject({
  options: staticOptions,
  shuffle: shuffleOptions,
  minRank: v.number().int().min(1).exactOptional(),
  maxRank: v.number().int().min(1).exactOptional(),
})
export type RankingProps = v.infer<typeof shape>

/** The number of ranked options an answer needs. Without `minRank`, every available rank must be filled. */
export function rankingLimits({ options, minRank, maxRank }: RankingProps): { readonly min: number; readonly max: number } {
  const max = Math.min(maxRank ?? options.length, options.length)
  return { min: Math.min(minRank ?? max, max), max }
}

export function rankLabel(rank: number): Text {
  return { en: `Rank ${rank}`, tr: `${rank}. sıra` }
}

export const rankingField: Extract<FieldTypeDef<RankingProps, string[]>, { readonly kind: 'field' }> = {
  name: 'ranking', version: 1, kind: 'field', category: 'choice', icon: 'number',
  label: { en: 'Ranking', tr: 'Sıralama' },
  propsSchema: shape.refine(({ options, minRank, maxRank }) =>
    (maxRank ?? 1) <= options.length && (minRank ?? 1) <= (maxRank ?? options.length),
  'The ranks must fit the available options, and the minimum must not exceed the maximum.'),
  defaultProps: { options: defaultChoices },
  exprType: { kind: 'list', item: 'string' },
  valueSchema(props) {
    const keys = new Set(props.options.map(option => option.value))
    return v.array(v.string())
      .refine(values => new Set(values).size === values.length && values.every(value => keys.has(value)), 'Rank distinct listed options.')
      .meta({ examples: [[...keys].slice(0, rankingLimits(props).max)] })
  },
  isEmpty: value => value === null || Array.isArray(value) && value.length === 0,
  validate(value, props) {
    const { min, max } = rankingLimits(props)
    if (value.length < min) return [{ code: 'core-fields.ranking_min', message: {
      en: min === 1 ? 'Rank at least one option.' : `Rank at least ${min} options.`, tr: `En az ${min} seçeneği sırala.`,
    } }]
    if (value.length > max) return [{ code: 'core-fields.ranking_max', message: {
      en: max === 1 ? 'Rank at most one option.' : `Rank at most ${max} options.`, tr: `En fazla ${max} seçeneği sırala.`,
    } }]
    return []
  },
  export: {
    columns: (node, props) => Array.from({ length: rankingLimits(props).max }, (_, index) => ({
      suffix: `rank.${index + 1}`, label: exportComponentLabel(node, rankLabel(index + 1), String(index + 1)),
    })),
    cells: (value, props, locale) => Array.from({ length: rankingLimits(props).max }, (_, index) => {
      const key = value?.[index]
      if (key === undefined) return null
      const option = props.options.find(candidate => candidate.value === key)
      return option && resolveText(option.label, locale, 'en') || key
    }),
  },
  ai: {
    description: 'Put options in order of preference or priority. The first item is the top choice.',
    propsHint: 'Give each option a unique value. Set maxRank to ask only for the top choices. Set minRank to accept a shorter ranking. Use first(key) to read the top choice in expressions.',
  },
}
