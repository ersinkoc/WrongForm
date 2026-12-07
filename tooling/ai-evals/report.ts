import { v } from '@oxog/vld'

const count = v.number().int().min(0)
const scores = v.object({
  total: count, first: count, withinThree: count,
  cases: v.array(v.object({ id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u), attempts: count,
    result: v.enum(['matched', 'expectation_missed', 'rejected', 'unavailable']), })),
})
const report = v.object({ schemaVersion: v.literal(1), scripted: scores, edits: scores.exactOptional() })
const labels = {
  matched: 'Matched', expectation_missed: 'Missed expectation', rejected: 'Invalid proposal', unavailable: 'Unavailable',
} as const

function formatCases({ total, first, withinThree, cases }: v.infer<typeof scores>) {
  return [
    '| Recorded runs | Cases |', '| --- | ---: |', `| Total | ${total} |`,
    `| Matched on first attempt | ${first} |`, `| Matched within three attempts | ${withinThree} |`,
    `| Missed or failed | ${total - withinThree} |`, '',
    '| Case | Attempts | Result |', '| --- | ---: | --- |',
    ...cases.map(({ id, attempts, result }) => `| ${id} | ${attempts} | ${labels[result]} |`), '',
  ]
}

export function recordedBuilderReport(raw: unknown) {
  const { scripted, edits } = report.parse(raw)
  return ['# Form generation evaluation', '', ...formatCases(scripted),
    ...(edits ? ['## Existing form edits', '', ...formatCases(edits)] : []),
  ].join('\n')
}
