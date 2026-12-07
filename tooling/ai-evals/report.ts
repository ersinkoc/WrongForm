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

export const localBuilderCaseScore = v.strictObject({
  id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u), attempts: count.max(3),
  feature: v.enum(['builder.generate', 'builder.edit']), result: v.enum(['matched', 'expectation_missed', 'rejected', 'unavailable']),
  details: v.array(v.string()).exactOptional(),
})

const localReference = v.object({
  schemaVersion: v.literal(1),
  reference: v.strictObject({
    status: v.literal('measured'), mode: v.literal('local'),
    model: v.string().regex(/^ollama:[A-Za-z0-9][A-Za-z0-9._:/-]{0,239}$/u), digest: v.string().regex(/^[a-f0-9]{64}$/u),
    total: v.literal(60), valid: count, matched: count, thresholdsMet: v.boolean(),
    cases: v.array(localBuilderCaseScore).min(60).max(60),
  }).refine(({ cases, valid, matched, thresholdsMet }) => {
    if (new Set(cases.map(item => item.id)).size !== 60 || cases.filter(item => item.feature === 'builder.edit').length !== 30) return false
    const scored = cases.filter(item => item.attempts >= 1)
    return scored.filter(item => item.result === 'matched' || item.result === 'expectation_missed').length === valid
      && scored.filter(item => item.result === 'matched').length === matched && thresholdsMet === (valid >= 57 && matched >= 51)
  }, 'Expected 60 distinct builder reference results and consistent thresholds.'),
})

export function localBuilderReport(raw: unknown) {
  const { reference } = localReference.parse(raw)
  return { passed: reference.thresholdsMet, markdown: [
    '# Reference form generation and editing', '', `Model ${reference.model} (sha256:${reference.digest}).`, '',
    `Valid within three attempts: ${reference.valid}/60 (target 57). Expected behavior: ${reference.matched}/60 (target 51).`, '',
    '| Case | Feature | Attempts | Result |', '| --- | --- | ---: | --- |',
    ...reference.cases.map(item => `| ${item.id} | ${item.feature} | ${item.attempts} | ${labels[item.result]} |`), '',
  ].join('\n') }
}
