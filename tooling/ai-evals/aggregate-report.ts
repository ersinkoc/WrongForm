import { v } from '@oxog/vld'

const count = v.number().int().min(0)
const report = v.strictObject({
  feature: v.literal('data.ask'), mode: v.literal('recorded'), model: v.literal('recorded'),
  reference: v.strictObject({ status: v.literal('not_configured'), minimumMatchRate: v.number().min(0).max(1), maximumLeaks: count }),
  cases: v.array(v.strictObject({
    id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u),
    matched: v.boolean(), leaked: v.boolean(), modelCalls: count, status: v.number().int().min(100).max(599),
    problem: v.string().regex(/^[a-z0-9_.]+$/u).exactOptional(),
  })),
  attempted: count, matched: count, leaks: count,
})

export function recordedAggregateReport(raw: unknown) {
  const { cases, attempted, matched, leaks, reference } = report.parse(raw)
  return [
    '# Form response aggregate evaluation',
    '',
    'Mode: recorded plans against synthetic PostgreSQL data.',
    '',
    '| Recorded runs | Cases |',
    '| --- | ---: |',
    `| Total | ${attempted} |`,
    `| Matching aggregate tables | ${matched} |`,
    `| Provider inputs with a privacy marker | ${leaks} |`,
    '',
    `Reference model accuracy was not measured. Its thresholds are ${reference.minimumMatchRate * 100}% matching tables and ${reference.maximumLeaks} privacy leaks.`,
    '',
    '| Case | HTTP | Model calls | Table | Privacy |',
    '| --- | ---: | ---: | --- | --- |',
    ...cases.map(({ id, matched, leaked, modelCalls, status, problem }) =>
      `| ${id} | ${status}${problem ? ' ' + problem : ''} | ${modelCalls} | ${matched ? 'Matched' : 'Mismatch'} | ${leaked ? 'Marker detected' : 'No marker detected'} |`),
    '',
  ].join('\n')
}
