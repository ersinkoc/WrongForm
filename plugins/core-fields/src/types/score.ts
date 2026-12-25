import { v } from '@oxog/vld'
import { resolveText, scoreQuestionsSchema, textSchema } from '@wrongform/plugin-sdk/client'
import type { FieldCheckIssue, FieldTypeDef, FormSchema, ScoreQuestion, Text } from '@wrongform/plugin-sdk/client'
import { exportComponentLabel } from './export-label.js'

const finite = v.number().refine(Number.isFinite, 'Expected a finite number.')
const distinct = (items: readonly { readonly value: string }[]) => new Set(items.map(item => item.value)).size === items.length
const threshold = v.strictObject({
  value: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u),
  label: textSchema.refine(text => Object.values(text).some(value => value.trim()), 'Enter a label.'),
  min: finite.meta({ title: 'builder.property.thresholdMin' }), max: finite.meta({ title: 'builder.property.thresholdMax' }),
  feedback: textSchema.meta({ 'x-wrongform-ui': 'localized-text', title: 'builder.property.thresholdFeedback' }).exactOptional(),
})
const shape = v.strictObject({
  questions: scoreQuestionsSchema.refine(distinct, 'Use distinct keys.').meta({ 'x-wrongform-ui': 'score-questions' }).default([]),
  thresholds: v.array(threshold).max(50).refine(distinct, 'Use distinct keys.').meta({ 'x-wrongform-ui': 'input-rows' }).default([]),
  display: v.enum(['form', 'receipt', 'hidden']).meta({ title: 'builder.property.scoreDisplay' }).default('receipt'),
})
export type ScoreProps = v.infer<typeof shape>
type Threshold = ScoreProps['thresholds'][number]

const pointsOf = (points: Readonly<Record<string, number>> | undefined, key: string) => points && Object.hasOwn(points, key) ? points[key] ?? 0 : 0

function choicePoints(answer: unknown, points: ScoreQuestion['points']): number {
  if (Array.isArray(answer)) return answer.reduce<number>((sum, item) => sum + choicePoints(item, points), 0)
  return typeof answer === 'string' || typeof answer === 'boolean' ? pointsOf(points, String(answer)) : 0
}

function answerPoints(answer: unknown, { points, cells, ranges, multiply = 0 }: ScoreQuestion): number {
  if (typeof answer === 'number') {
    if (!ranges) return answer * multiply
    return ranges.find(({ min = -Infinity, max = Infinity }) => min <= answer && answer <= max)?.points ?? 0
  }
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) return choicePoints(answer, points)
  return Object.entries(answer).reduce((sum, [row, cell]) => sum + (cells && Object.hasOwn(cells, row) ? choicePoints(cell, cells[row]) : 0), 0)
}

/** Adds the points of every answer. A question that is hidden or not answered adds nothing. */
export function scoreTotal(questions: readonly ScoreQuestion[], answers: Readonly<Record<string, unknown>>): number {
  const sum = questions.reduce((total, question, index) => total + answerPoints(answers[`questions.${index}.source`], question), 0)
  return Math.round(sum * 1e6) / 1e6 || 0
}

export function scoreThreshold(value: number | null | undefined, thresholds: readonly Threshold[]): Threshold | undefined {
  return typeof value === 'number' ? thresholds.find(({ min, max }) => min <= value && value <= max) : undefined
}

/** An empty translation falls back to the default language of the form. */
export function scoreLabel(text: Text | undefined, locale: string, defaultLocale: string): string {
  return text ? text[locale]?.trim() || resolveText(text, defaultLocale, 'en') : ''
}

export function scoreText(value: number, locale: string): string {
  return new Intl.NumberFormat([locale, 'en'], { maximumFractionDigits: 6 }).format(value)
}

const decimals = (value: number) => (String(value).split('.')[1] ?? '').length

function questionNumbers({ points = {}, cells = {}, ranges = [], multiply = 0 }: ScoreQuestion): number[] {
  return [...Object.values(points), ...Object.values(cells).flatMap(row => Object.values(row)), ...ranges.map(range => range.points), multiply]
}

type Node = FormSchema['nodes'][keyof FormSchema['nodes']]
type Path = FieldCheckIssue['path']

function checkRanges(items: readonly { readonly min: number; readonly max: number; readonly path: Path }[]): FieldCheckIssue[] {
  const issues = items.filter(({ min, max }) => min > max).map(({ path }): FieldCheckIssue =>
    ({ code: 'core-fields.score_range_invalid', severity: 'error', path, message: 'The start of a range must not be greater than its end.' }))
  const sorted = items.filter(({ min, max }) => min <= max).toSorted((first, second) => first.min - second.min)
  let end: number | undefined
  for (const { min, max, path } of sorted) {
    if (end !== undefined && min <= end) issues.push({ code: 'core-fields.score_range_overlap', severity: 'error', path, message: 'This range overlaps another one.' })
    end = Math.max(end ?? max, max)
  }
  return issues
}

/** Finds scores between two neighbouring thresholds, in the smallest step that the points can produce. */
function thresholdGaps(questions: readonly ScoreQuestion[], thresholds: readonly Threshold[], path: Path): FieldCheckIssue[] {
  const step = 10 ** -Math.max(0, ...questions.flatMap(questionNumbers).map(decimals))
  const sorted = [...thresholds.entries()].toSorted(([, first], [, second]) => first.min - second.min)
  return sorted.flatMap(([index, { min }], position) => {
    const previous = sorted[position - 1]?.[1]
    return previous && min - previous.max > step + 1e-9 ? [{ code: 'core-fields.score_range_gap', severity: 'warning' as const,
      path: [...path, index, 'min'], message: `Scores between ${previous.max} and ${min} have no threshold.` }] : []
  })
}

function checkTexts(text: Text | undefined, path: Path, { defaultLocale, locales }: FormSchema['settings']): FieldCheckIssue[] {
  if (!text) return []
  return locales.filter(locale => !text[locale]?.trim()).map(locale => locale === defaultLocale
    ? { code: 'text.missing_default', severity: 'error', path: [...path, locale], message: 'Enter this text in the default language.' }
    : { code: 'text.missing_translation', severity: 'warning', path: [...path, locale],
      message: 'This text is not translated. The default language is shown instead.' })
}

const initialValue = '0'

function checkScore(node: Node, schema: FormSchema): FieldCheckIssue[] {
  const props = shape.safeParse(node.props).data
  if (!props) return []
  const { questions, thresholds } = props
  const path = ['nodes', node.id, 'props']
  const issues: FieldCheckIssue[] = []
  if (node.logic?.value !== initialValue) issues.push({ code: 'core-fields.score_source', severity: 'error', path: ['nodes', node.id, 'logic', 'value'],
    message: 'This field is calculated from its questions. Restore its value expression.' })
  if (!questions.length) issues.push({ code: 'core-fields.score_empty', severity: 'error', path: [...path, 'questions'], message: 'Add at least one question to the score.' })
  for (const [index, { ranges }] of questions.entries()) if (ranges) issues.push(...checkRanges(ranges.map(({ min = -Infinity, max = Infinity }, position) =>
    ({ min, max, path: [...path, 'questions', index, 'ranges', position] }))))
  issues.push(...checkRanges(thresholds.map(({ min, max }, index) => ({ min, max, path: [...path, 'thresholds', index] }))),
    ...thresholdGaps(questions, thresholds, [...path, 'thresholds']))
  for (const [index, { label, feedback }] of thresholds.entries()) issues.push(
    ...checkTexts(label, [...path, 'thresholds', index, 'label'], schema.settings),
    ...checkTexts(feedback, [...path, 'thresholds', index, 'feedback'], schema.settings))
  return issues
}

const resultLabel: Text = { en: 'Result', tr: 'Sonuç' }

export const scoreField: Extract<FieldTypeDef<ScoreProps, number>, { kind: 'field' }> = {
  name: 'score', version: 1, kind: 'field', category: 'computed', icon: 'number',
  label: { en: 'Score', tr: 'Puan' }, propsSchema: shape, defaultProps: { questions: [], thresholds: [], display: 'receipt' },
  exprType: 'number', expressions: { 'questions.*.source': 'unknown' },
  defaultValueExpression: initialValue, managedValueExpression: () => initialValue,
  designOnly: props => props.display !== 'form',
  resolveValue: (_value, { questions }, answers) => scoreTotal(questions, answers),
  valueSchema: () => v.number().meta({ examples: [0] }),
  check: checkScore,
  receipt(value, { thresholds, display }, { locale, defaultLocale }) {
    if (display === 'hidden') return
    const reached = scoreThreshold(value, thresholds)
    const title = scoreLabel(reached?.label, locale, defaultLocale)
    const text = scoreLabel(reached?.feedback, locale, defaultLocale)
    return { value: scoreText(value, locale), ...(title && { title }), ...(text && { text }) }
  },
  export: {
    columns: node => [{ suffix: '', label: node.label ?? { en: node.key } },
      { suffix: 'result', label: exportComponentLabel(node, resultLabel, 'result') }],
    cells(value, { thresholds }, locale) {
      const reached = scoreThreshold(value, thresholds)
      return [value ?? null, reached ? scoreLabel(reached.label, locale, 'en') || reached.value : null]
    },
  },
  ai: {
    description: 'Adds points for the answers of other questions, for quizzes and assessments. Other rules can read the total as a number.',
    propsHint: 'Each question has a unique value and a source expression with the key of a question outside repeating groups. Use points for option keys (true and false for yes/no), cells for matrix rows and columns, and ranges or multiply for numbers. Thresholds must not overlap. Set logic.value to "0".',
  },
}
