import { v } from '@oxog/vld'

const result = v.strictObject({
  feature: v.literal('builder.rule'), mode: v.enum(['recorded', 'reference']),
  model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,246}$/u), digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  promptVersion: v.number().int().positive().exactOptional(),
  total: v.literal(80), matched: v.number().int().min(0).max(80),
  cases: v.array(v.strictObject({ id: v.string().regex(/^[a-z0-9-]+$/u), locale: v.enum(['en', 'tr']),
    attempts: v.number().int().min(0).max(3), matched: v.boolean(), elapsedMs: v.number().int().nonnegative().exactOptional(),
    error: v.string().regex(/^[a-z][a-z0-9_.]*$/u).exactOptional() })).min(80).max(80),
}).refine(({ mode, model, digest, cases, matched }) => {
  const validModel = mode === 'recorded' ? model === 'recorded' && digest === undefined : model.startsWith('ollama:') && digest !== undefined
  return validModel && new Set(cases.map(item => item.id)).size === 80 && cases.filter(item => item.locale === 'tr').length === 40
    && cases.filter(item => item.matched).length === matched && cases.every(item => !item.matched || (!item.error && item.attempts > 0))
}, 'The rule cases, totals or model identity do not match.')

export function ruleEvaluationReport(raw: unknown) {
  const data = result.parse(raw)
  const passed = data.matched / data.total >= 0.9
  const percent = (data.matched / data.total * 100).toFixed(1) + '%'
  const status = data.mode === 'recorded' ? 'Recorded replies verify the rule loop and behavior checks.'
    : passed ? 'The reference model met the rule behavior threshold.' : 'The reference model missed the rule behavior threshold.'
  const lines = ['# Builder rule evaluation', '', status, '',
    `- Model: ${data.model}`, ...(data.digest ? [`- Digest: ${data.digest}`] : []),
    ...(data.promptVersion ? [`- Prompt version: ${data.promptVersion}`] : []),
    `- Behavior match: ${data.matched}/${data.total} (${percent})`, '- Required behavior match: 90%', '',
    '| Case | Language | Attempts | Result |', '| --- | --- | ---: | --- |',
    ...data.cases.map(item => `| ${item.id} | ${item.locale} | ${item.attempts} | ${item.matched ? 'Match' : item.error ?? 'Different behavior'} |`), '',
  ]
  return { markdown: lines.join('\n'), passed }
}
