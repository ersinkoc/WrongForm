import { v } from '@oxog/vld'
import { classificationCases, classificationLabels } from './datasets/classification/cases.ts'

const expected = new Map(classificationCases.map(item => [item.id, item]))
const result = v.strictObject({
  feature: v.literal('submission.classify'), mode: v.enum(['recorded', 'reference']),
  model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,246}$/u), digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  promptVersion: v.number().int().positive(), total: v.literal(200), matched: v.number().int().min(0).max(200),
  cases: v.array(v.strictObject({ id: v.string().regex(/^[a-z0-9-]+$/u), locale: v.enum(['en', 'tr']),
    category: v.string(), matched: v.boolean(), elapsedMs: v.number().int().nonnegative().exactOptional(),
    error: v.string().regex(/^[a-z][a-z0-9_.]*$/u).exactOptional() })).min(200).max(200),
}).refine(({ mode, model, digest, cases, matched }) => {
  const validModel = mode === 'recorded' ? model === 'recorded' && digest === undefined : model.startsWith('ollama:') && digest !== undefined
  return validModel && new Set(cases.map(item => item.id)).size === 200 && cases.filter(item => item.matched).length === matched
    && cases.every(item => {
      const fixture = expected.get(item.id)
      return item.locale === fixture?.locale && item.category === fixture.expected && (!item.matched || !item.error)
    })
}, 'The classification dataset, totals, or model identity do not match.')

export function classificationEvaluationReport(raw: unknown) {
  const data = result.parse(raw)
  const passed = data.mode === 'recorded' ? data.matched === data.total : data.matched / data.total >= 0.85
  const percent = (data.matched / data.total * 100).toFixed(1) + '%'
  const status = data.mode === 'recorded' ? 'Recorded replies verify the response analysis path.'
    : passed ? 'The reference model met the classification threshold.' : 'The reference model missed the classification threshold.'
  const counts = (category: string, locale: string) => {
    const group = data.cases.filter(item => item.category === category && item.locale === locale)
    return `${group.filter(item => item.matched).length}/${group.length}`
  }
  const lines = ['# Submission classification evaluation', '', status, '',
    `- Model: ${data.model}`, ...(data.digest ? [`- Digest: ${data.digest}`] : []), `- Prompt version: ${data.promptVersion}`,
    `- Correct category: ${data.matched}/${data.total} (${percent})`, '- Required reference accuracy: 85%', '',
    '| Category | English | Turkish |', '| --- | ---: | ---: |',
    ...classificationLabels.map(({ key }) => `| ${key} | ${counts(key, 'en')} | ${counts(key, 'tr')} |`), '',
    '| Case | Language | Expected category | Result |', '| --- | --- | --- | --- |',
    ...data.cases.map(item => `| ${item.id} | ${item.locale} | ${item.category} | ${item.matched ? 'Match' : item.error ?? 'Different category'} |`), '',
  ]
  return { markdown: lines.join('\n'), passed }
}
