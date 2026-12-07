import { v } from '@oxog/vld'
import { digitizeAccuracy } from './digitize-metrics.ts'

const count = v.number().int().nonnegative()
const fraction = v.number().min(0).max(1)
const counts = {
  expected: count, detected: count, matched: count, correctTypes: count, boxedMatches: count,
}
const outcome = v.strictObject({
  id: v.string().regex(/^[a-z0-9-]+$/u), source: v.enum(['pdf', 'scan']), ...counts,
  elapsedMs: count.exactOptional(), error: v.string().regex(/^[a-z][a-z0-9_.]*$/u).exactOptional(),
})
const results = v.strictObject({
  feature: v.literal('digitize'), mode: v.enum(['recorded', 'reference']),
  model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,246}$/u), digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  ...counts, fieldF1: fraction, typeAccuracy: fraction, cases: v.array(outcome).min(25).max(25),
}).refine(report => {
  const { mode, model, digest, cases } = report
  if (mode === 'recorded' ? model !== 'recorded' || digest !== undefined : !model.startsWith('ollama:') || digest === undefined) return false
  if (new Set(cases.map(item => item.id)).size !== cases.length || new Set(cases.map(item => item.source)).size !== 2) return false
  if (!cases.every(item => item.matched <= Math.min(item.expected, item.detected) &&
    item.correctTypes <= item.matched && item.boxedMatches <= item.matched)) return false
  const metrics = digitizeAccuracy(report)
  return metrics.fieldF1 === report.fieldF1 && metrics.typeAccuracy === report.typeAccuracy &&
    (Object.keys(counts) as (keyof typeof counts)[]).every(key => cases.reduce((sum, item) => sum + item[key], 0) === report[key])
}, 'The corpus totals, model details or score are invalid.')

export function digitizeEvaluationReport(raw: unknown) {
  const data = results.parse(raw)
  const recorded = data.mode === 'recorded'
  const passed = data.fieldF1 >= 0.85 && data.typeAccuracy >= 0.8
  const percent = (value: number) => (value * 100).toFixed(1) + '%'
  const status = recorded ? 'Recorded replies verify parsing and scoring. Reference model performance was not measured.'
    : passed ? 'The reference model met the field detection and type accuracy thresholds.'
      : 'The reference model did not meet both thresholds.'
  return {
    passed,
    markdown: [
      '# Form digitization evaluation', '',
      recorded ? 'Mode: recorded replies on generated PDF and scanned pages.'
        : `Mode: local reference model \`${data.model}\`. Model digest \`${data.digest}\`.`,
      '',
      `Field F1: ${percent(data.fieldF1)} (target 85%). Type accuracy among matched fields: ${percent(data.typeAccuracy)} (target 80%).`,
      `Matched fields with a source box: ${data.boxedMatches}/${data.matched}.`,
      status, '',
      '| Form | Source | Expected | Found | Matched | Correct type | Source boxes | Result |',
      '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
      ...data.cases.map(item =>
        `| ${item.id} | ${item.source} | ${item.expected} | ${item.detected} | ${item.matched} | ${item.correctTypes} | ${item.boxedMatches} | ${item.error ?? 'Read'} |`),
      '',
    ].join('\n'),
  }
}
