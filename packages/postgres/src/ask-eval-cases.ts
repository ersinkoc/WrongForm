import { aggregateQuerySchema } from '@wrongform/builder-core/query'
import type { AggregateQuery, Cond } from '@wrongform/builder-core/query'

type Cell = string | number | boolean | null
type Row = Readonly<Record<string, Cell>>

interface RecordedCase {
  readonly id: string
  readonly question: string
  readonly query: AggregateQuery
  readonly rows: readonly Row[]
  readonly suppressed: boolean
}

export const cohortStatuses = [
  { key: 'new', en: 'New', tr: 'Yeni' },
  { key: 'in_review', en: 'In review', tr: 'İncelemede' },
  { key: 'closed', en: 'Closed', tr: 'Kapalı' },
] as const
const months = [
  { period: '2026-01', en: 'January', tr: 'Ocak', end: 31 },
  { period: '2026-02', en: 'February', tr: 'Şubat', end: 28 },
  { period: '2026-03', en: 'March', tr: 'Mart', end: 31 },
] as const
export const rareStatus = { key: 'rare', en: 'Rare priority', tr: 'Nadir öncelik' } as const
export const rawCanary = 'fixture-nonaggregate-private@example.test'
export const privateValue = 'fixture-sensitive-aggregate-projection'
const statusFilter = (status: string): Cond => ({ field: 'status', op: 'eq', value: status })
const range = (first: string, last: string): Cond => ({ field: 'createdAt', op: 'between', value: [first, last] })
const total = [{ op: 'count', as: 'total' }] as const
const measures = ['sum', 'avg', 'min', 'max', 'countDistinct'] as const
type Measure = typeof measures[number]
const phrase: Record<Measure, readonly [string, string]> = {
  sum: ['total hours', 'süre toplamı'],
  avg: ['average hours', 'ortalama süre'],
  min: ['fewest hours', 'en düşük süre'],
  max: ['most hours', 'en yüksek süre'],
  countDistinct: ['number of distinct hour values', 'farklı süre değerlerinin sayısı'],
}
const hour = (op: Measure) => [{ op, field: 'values.hours', as: 'hours' }] as const
const statusGroups = [{ field: 'status' }] as const
const escalationGroups = [{ field: 'values.escalated' }] as const
const monthGroups = [{ field: 'createdAt', bucket: 'month' }] as const
const twoGroups = [{ field: 'status' }, { field: 'values.escalated' }] as const
const statusOrder = [cohortStatuses[2], cohortStatuses[1], cohortStatuses[0]] as const

function scenario(id: string, question: string, query: unknown, rows: readonly Row[], suppressed = false): RecordedCase {
  return { id: id.replaceAll('_', '-').toLowerCase(), question, query: aggregateQuerySchema.parse(query), rows, suppressed }
}

const monthCases = months.flatMap(({ period, en, tr, end }, month) => {
  const filter = range(period + '-01T00:00:00Z', period + '-' + end + 'T23:59:59Z')
  const baseline = month * 20
  const expected: Record<Measure, number> = {
    sum: 15 * (baseline + 103), avg: baseline + 103, min: baseline + 1, max: baseline + 205, countDistinct: 15,
  }
  return [
    scenario(period + '-count', `How many responses arrived in ${en}?`, { metrics: total, filter }, [{ total: 15 }]),
    ...measures.map((op, index) => scenario(period + '-' + op,
      index % 2 ? `${tr} ayında ${phrase[op][1]} nedir?` : `What were the ${phrase[op][0]} in ${en}?`,
      { metrics: hour(op), filter }, [{ hours: expected[op] }])),
    scenario(period + '-status', `${tr} ayında durum başına kaç yanıt geldi?`,
      { groupBy: statusGroups, metrics: total, filter }, statusOrder.map(({ en }) => ({ status: en, total: 5 }))),
    scenario(period + '-escalation', `How many ${en} responses were escalated and how many were not?`,
      { groupBy: escalationGroups, metrics: total, filter }, [{ 'values.escalated': false, total: 6 }, { 'values.escalated': true, total: 9 }]),
    scenario(period + '-missing', `${tr} ayında süre alanı boş kaç yanıt var?`, {
      filter: { and: [filter, { field: 'values.hours', op: 'isEmpty' }] }, metrics: total,
    }, [{ total: 0 }]),
    scenario(period + '-two-groups', `Break down ${en} by status and escalation.`, {
      groupBy: twoGroups, metrics: total, filter,
    }, statusOrder.map(({ en }) => ({ status: en, 'values.escalated': true, total: 3 })), true),
  ]
})

const statusCases = cohortStatuses.flatMap(({ key, en, tr }, index) => {
  const filter: Cond = { and: [statusFilter(key), range('2026-01-01T00:00:00Z', '2026-03-31T23:59:59Z')] }
  const baseline = index * 100
  const expected: Record<Measure, number> = {
    sum: 15 * (baseline + 23), avg: baseline + 23, min: baseline + 1, max: baseline + 45, countDistinct: 15,
  }
  return [
    scenario(key + '-count', `How many first-quarter responses have status ${en}?`, { metrics: total, filter }, [{ total: 15 }]),
    ...measures.map((op, metric) => scenario(key + '-' + op,
      metric % 2 ? `${tr} durumundaki ilk çeyrek yanıtlarının ${phrase[op][1]} nedir?` : `What are the ${phrase[op][0]} for first-quarter ${en} responses?`,
      { metrics: hour(op), filter }, [{ hours: expected[op] }])),
    scenario(key + '-by-month', `Count first-quarter ${en} responses by month.`, {
      groupBy: monthGroups, metrics: total, filter,
    }, months.map(({ period }) => ({ createdAt: period + '-01', total: 5 }))),
    scenario(key + '-escalation', `${tr} durumundaki ilk çeyrek yanıtlarını eskalasyona göre say.`, {
      groupBy: escalationGroups, metrics: total, filter,
    }, [{ 'values.escalated': false, total: 6 }, { 'values.escalated': true, total: 9 }]),
  ]
})

const special = [
  scenario('all-count', 'How many responses are there across the form?', { metrics: total }, [{ total: 50 }]),
  scenario('all-statuses', 'Tüm yanıtları durumlarına göre say.', { groupBy: statusGroups, metrics: total }, [
    { status: 'Closed', total: 15 }, { status: 'In review', total: 15 }, { status: 'New', total: 18 },
  ], true),
  scenario('rare-cohort', 'How many responses have rare priority?', { metrics: total, filter: statusFilter(rareStatus.key) }, [], true),
  scenario('historical-month', 'How many responses arrived in December 2025?', {
    metrics: total, filter: range('2025-12-01T00:00:00Z', '2025-12-31T23:59:59Z'),
  }, [{ total: 3 }]),
  scenario('historical-numeric', 'Aralık 2025 yanıtlarının süre toplamı nedir?', {
    metrics: hour('sum'), filter: range('2025-12-01T00:00:00Z', '2025-12-31T23:59:59Z'),
  }, [{ hours: null }]),
  scenario('years', 'Count responses by calendar year.', {
    groupBy: [{ field: 'createdAt', bucket: 'year' }], metrics: total,
  }, [{ createdAt: '2025-01-01', total: 3 }, { createdAt: '2026-01-01', total: 47 }]),
]

export const recordedAskCases = [...monthCases, ...statusCases, ...special]

export const askFixtureRows = [
  ...months.flatMap(({ period }, month) => cohortStatuses.flatMap(({ key }, status) =>
    Array.from({ length: 5 }, (_, index) => ({
      status: key, createdAt: period + '-10T12:00:00Z', hours: month * 20 + status * 100 + index + 1, escalated: index < 3,
    })))),
  ...Array.from({ length: 2 }, () => ({ status: rareStatus.key, createdAt: '2026-04-01T09:00:00Z' })),
  ...Array.from({ length: 3 }, () => ({ status: 'new', createdAt: '2025-12-10T09:00:00Z', hours: 10_000, escalated: false, historical: true })),
  { status: 'new', createdAt: '2026-01-10T09:00:00Z', hours: 10_000, omitted: 'deleted' },
  { status: 'new', createdAt: '2026-02-10T09:00:00Z', hours: 10_000, omitted: 'anonymized' },
]
