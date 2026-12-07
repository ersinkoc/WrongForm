import { v } from '@oxog/vld'

const count = v.number().int().min(0)
const report = v.object({
  schemaVersion: v.literal(1),
  scripted: v.object({
    total: count, first: count, withinThree: count,
    cases: v.array(v.object({
      id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u),
      attempts: count,
      result: v.enum(['matched', 'expectation_missed', 'rejected', 'unavailable']),
    })),
  }),
})
const labels = {
  matched: 'Matched', expectation_missed: 'Missed expectation', rejected: 'Invalid proposal', unavailable: 'Unavailable',
} as const

export function recordedBuilderReport(raw: unknown) {
  const { scripted: { total, first, withinThree, cases } } = report.parse(raw)
  return [
    '# Form generation evaluation',
    '',
    '| Recorded runs | Cases |',
    '| --- | ---: |',
    `| Total | ${total} |`,
    `| Matched on first attempt | ${first} |`,
    `| Matched within three attempts | ${withinThree} |`,
    `| Missed or failed | ${total - withinThree} |`,
    '',
    '| Case | Attempts | Result |',
    '| --- | ---: | --- |',
    ...cases.map(({ id, attempts, result }) => `| ${id} | ${attempts} | ${labels[result]} |`),
    '',
  ].join('\n')
}
