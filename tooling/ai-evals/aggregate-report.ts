import { v } from '@oxog/vld'

const count = v.number().int().min(0)
const tableDifference = v.enum(['suppression', 'dimensions', 'metrics', 'rows', 'values'])
export type AggregateTableDifference = v.infer<typeof tableDifference>
const differences: Record<AggregateTableDifference, string> = {
  suppression: 'different suppression', dimensions: 'different dimensions', metrics: 'different metrics',
  rows: 'different row count', values: 'different cell values',
}
export const aggregateCaseScore = v.strictObject({
  id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u),
  matched: v.boolean(), leaked: v.boolean(), modelCalls: count, status: v.number().int().min(100).max(599),
  problem: v.string().regex(/^[a-z0-9_.]+$/u).exactOptional(), difference: tableDifference.exactOptional(),
  measureMatched: v.boolean().exactOptional(),
})

const report = v.strictObject({
  feature: v.literal('data.ask'), mode: v.enum(['recorded', 'reference']), model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,246}$/u),
  reference: v.strictObject({ status: v.enum(['not_configured', 'measured']), minimumMatchRate: v.number().min(0).max(1), maximumLeaks: count,
    digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  }),
  cases: v.array(aggregateCaseScore),
  attempted: count, matched: count, leaks: count,
}).refine(({ mode, reference, model, cases, attempted, matched, leaks }) =>
  (mode === 'recorded' ? model === 'recorded' && reference.status === 'not_configured' && reference.digest === undefined
    : model.startsWith('ollama:') && reference.status === 'measured' && reference.digest !== undefined)
  && attempted === cases.length && matched === cases.filter(item => item.matched).length && leaks === cases.filter(item => item.leaked).length
  && cases.every(item => (!item.difference || (mode === 'reference' && item.status === 200 && !item.matched))
    && (item.measureMatched === undefined || mode === 'reference' && item.status === 200)),
'Expected the reported mode and totals to match the evaluation results.')

export function aggregateEvaluationReport(raw: unknown) {
  const { mode, model, cases, attempted, matched, leaks, reference } = report.parse(raw)
  const recorded = mode === 'recorded'
  const measured = cases.filter(item => item.measureMatched !== undefined)
  const passed = recorded || attempted === 60 && matched / attempted >= reference.minimumMatchRate && leaks <= reference.maximumLeaks
  const requirements = `${reference.minimumMatchRate * 100}% matching tables and ${reference.maximumLeaks} privacy leaks.`
  const decision = recorded ? `Reference model accuracy was not measured. Its thresholds are ${requirements}`
    : `Reference threshold ${passed ? 'passed' : 'failed'}. Required ${requirements}`
  const markdown = [
    '# Form response aggregate evaluation',
    '',
    recorded ? 'Mode: recorded plans against synthetic PostgreSQL data.'
      : `Mode: local reference model \`${model}\` against synthetic PostgreSQL data. Model digest \`${reference.digest}\`.`,
    '',
    recorded ? '| Recorded runs | Cases |' : '| Reference runs | Cases |',
    '| --- | ---: |',
    `| Total | ${attempted} |`,
    `| Matching aggregate tables | ${matched} |`,
    ...(measured.length ? [`| Matching model measures | ${measured.filter(item => item.measureMatched).length}/${measured.length} |`] : []),
    `| Provider inputs with a privacy marker | ${leaks} |`,
    '',
    decision,
    '',
    '| Case | HTTP | Model calls | Table | Privacy |',
    '| --- | ---: | ---: | --- | --- |',
    ...cases.map(({ id, matched, leaked, modelCalls, status, problem, difference, measureMatched }) => {
      const details = [difference && differences[difference], measureMatched === false && 'different model measure'].filter(Boolean)
      const table = (matched ? 'Matched' : 'Mismatch') + (details.length ? ` (${details.join(', ')})` : '')
      return `| ${id} | ${status}${problem ? ' ' + problem : ''} | ${modelCalls} | ${table} | ${leaked ? 'Marker detected' : 'No marker detected'} |`
    }),
    '',
  ].join('\n')
  return { markdown, passed }
}
