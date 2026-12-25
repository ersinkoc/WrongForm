import { expect, test } from 'vitest'
import { printScore } from '../print/score.js'
import { scoreField, scoreTotal } from './score.js'
import type { ScoreProps } from './score.js'

type Check = NonNullable<typeof scoreField.check>
const thresholds: ScoreProps['thresholds'] = [
  { value: 'low', label: { en: 'Low', tr: 'Düşük' }, min: 0, max: 20 },
  { value: 'high', label: { en: 'High', tr: 'Yüksek' }, min: 21, max: 40, feedback: { en: 'Well done', tr: 'Tebrikler' } },
]
const question = { value: 'q1', source: 'color', points: { red: 5, blue: -2 } }
const props = (extra: Partial<ScoreProps> = {}): ScoreProps => ({ questions: [question], thresholds, display: 'receipt', ...extra })
const total = (extra: object, answer: unknown) =>
  scoreTotal([{ value: 'q', source: 'a', ...extra }], { 'questions.0.source': answer })

test('scores choice, yes/no, number and matrix answers', () => {
  const points = { red: 5, blue: -2, true: 3 }
  expect([total({ points }, 'red'), total({ points }, ['red', 'blue']), total({ points }, true), total({ points }, false), total({ points }, 'removed')])
    .toEqual([5, 3, 3, 0, 0])
  expect([total({ multiply: 2.5 }, 3), total({ multiply: -1 }, 0), total({}, 3)]).toEqual([7.5, 0, 0])
  const ranges = [{ max: 17, points: 1 }, { min: 18, max: 64, points: 2 }, { min: 65, points: 3 }]
  expect([-5, 17, 17.5, 18, 65, 900].map(age => total({ ranges }, age))).toEqual([1, 1, 0, 2, 3, 3])
  const cells = { speed: { good: 2, bad: 0 }, price: { good: 4 } }
  expect(total({ cells }, { speed: 'good', price: ['good', 'bad'], other: 'good' })).toBe(6)
  expect([null, undefined, 'constructor', '__proto__'].map(answer => total({ points, cells }, answer))).toEqual([0, 0, 0, 0])
})

test('adds questions without floating point noise and ignores the stored value', () => {
  const questions = [0.1, 0.2].map((point, index) => ({ value: `q${index}`, source: `a${index}`, points: { yes: point } }))
  const answers = { 'questions.0.source': 'yes', 'questions.1.source': 'yes' }
  expect(scoreTotal(questions, answers)).toBe(0.3)
  expect(scoreField.resolveValue?.(9999, props({ questions }), answers)).toBe(0.3)
  expect(scoreField.managedValueExpression?.(props())).toBe('0')
})

test('stops publication for broken scores and warns about gaps and missing translations', () => {
  const schema = { settings: { defaultLocale: 'en', locales: ['en', 'tr'] } } as Parameters<Check>[1]
  const check = (value: ScoreProps, logic: object = { value: '0' }) =>
    scoreField.check?.({ id: 'nd_01', kind: 'field', type: 'core-fields/score', typeVersion: 1, key: 'score', props: value, layout: { span: 12 }, logic } as Parameters<Check>[0], schema)
      .map(({ code, severity, path }) => [code, severity, path.slice(3).join('.')])
  expect(check(props())).toEqual([])
  expect(check(props(), {})).toEqual([['core-fields.score_source', 'error', 'value']])
  expect(check(props({ questions: [] }))).toEqual([['core-fields.score_empty', 'error', 'questions']])
  const [low, high] = [thresholds[0]!, thresholds[1]!]
  expect(check(props({ thresholds: [high, { ...low, max: 21 }] }))).toEqual([['core-fields.score_range_overlap', 'error', 'thresholds.0']])
  expect(check(props({ thresholds: [{ ...low, min: 30 }, high] }))).toEqual([['core-fields.score_range_invalid', 'error', 'thresholds.0'],
  ])
  expect(check(props({ thresholds: [low, { ...high, min: 25 }] }))).toEqual([['core-fields.score_range_gap', 'warning', 'thresholds.1.min']])
  expect(check(props({ questions: [{ ...question, points: { red: 0.5 } }] }))).toEqual([['core-fields.score_range_gap', 'warning', 'thresholds.1.min']])
  expect(check(props({ questions: [{ value: 'q', source: 'age', ranges: [{ max: 5, points: 1 }, { min: 5, points: 2 }] }] })))
    .toEqual([['core-fields.score_range_overlap', 'error', 'questions.0.ranges.1']])
  expect(check(props({ thresholds: [low, { ...high, label: { tr: 'Yüksek' }, feedback: { en: 'Well done' } }] }))).toEqual([
    ['text.missing_default', 'error', 'thresholds.1.label.en'], ['text.missing_translation', 'warning', 'thresholds.1.feedback.tr']])
})

test('shows, exports and prints the score with its result, and falls back to the default language', () => {
  const context = { locale: 'tr', defaultLocale: 'en' }
  expect(scoreField.receipt?.(25, props(), context)).toEqual({ value: '25', title: 'Yüksek', text: 'Tebrikler' })
  expect(scoreField.receipt?.(1.5, props({ thresholds: [] }), context)).toEqual({ value: '1,5' })
  const partial = props({ thresholds: [{ ...thresholds[1]!, label: { en: 'High', tr: ' ' }, feedback: { en: 'Well done' } }] })
  expect(scoreField.receipt?.(25, partial, context)).toEqual({ value: '25', title: 'High', text: 'Well done' })
  expect(scoreField.receipt?.(25, props({ display: 'hidden' }), context)).toBeUndefined()
  expect((['form', 'receipt', 'hidden'] as const).map(display => scoreField.designOnly?.(props({ display })))).toEqual([false, true, true])
  const node = { id: 'nd_01', kind: 'field', type: 'core-fields/score', typeVersion: 1, key: 'score', label: { en: 'Test score' }, props: {}, layout: { span: 12 } } as const
  expect(scoreField.export?.columns(node, props()).map(({ suffix, label }) => [suffix, label.en])).toEqual([['', 'Test score'], ['result', 'Test score · Result']])
  expect([25, 90, undefined].map(value => scoreField.export?.cells(value, props(), 'en'))).toEqual([[25, 'High'], [90, null], [null, null]])
  const print = { ...context, showEmpty: false }
  expect([printScore(25, props(), print), printScore(3, props(), print), printScore(undefined, props(), print)]).toEqual(['25 · Yüksek\nTebrikler', '3 · Düşük', undefined])
})
