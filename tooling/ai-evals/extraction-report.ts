import { v } from '@oxog/vld'
import { extractionCases } from './datasets/extraction/cases.ts'
import type { ExtractionCase } from './datasets/extraction/cases.ts'

const fixtures = new Map<string, ExtractionCase>(extractionCases.map(item => [item.id, item]))
const result = v.strictObject({
  feature: v.literal('submission.extract'), mode: v.enum(['recorded', 'reference']),
  model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,246}$/u), digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  promptVersion: v.number().int().positive(), correct: v.number().int().min(0).max(120), expected: v.literal(120),
  cases: v.array(v.strictObject({ id: v.string().regex(/^[a-z0-9-]+$/u), locale: v.enum(['en', 'tr']), source: v.enum(['pdf', 'scan']),
    correct: v.number().int().min(0).max(3), expected: v.literal(3), elapsedMs: v.number().int().nonnegative().exactOptional(),
    error: v.string().regex(/^[a-z][a-z0-9_.]*$/u).exactOptional() })).min(40).max(40),
}).refine(({ mode, model, digest, cases, correct }) => {
  const validModel = mode === 'recorded' ? model === 'recorded' && digest === undefined : model.startsWith('ollama:') && digest !== undefined
  return validModel && new Set(cases.map(item => item.id)).size === 40 && cases.reduce((sum, item) => sum + item.correct, 0) === correct
    && cases.every(item => {
      const fixture = fixtures.get(item.id)
      return item.locale === fixture?.locale && item.source === fixture.source && (!item.error || item.correct === 0)
    })
}, 'The extraction dataset, totals, or model identity do not match.')

export function extractionEvaluationReport(raw: unknown) {
  const data = result.parse(raw)
  const passed = data.mode === 'recorded' ? data.correct === data.expected : data.correct / data.expected >= 0.85
  const percent = (data.correct / data.expected * 100).toFixed(1) + '%'
  const status = data.mode === 'recorded' ? 'Recorded replies verify the document extraction path.'
    : passed ? 'The reference model met the field accuracy threshold.' : 'The reference model missed the field accuracy threshold.'
  const counts = (locale: 'en' | 'tr', source: 'pdf' | 'scan') => {
    const group = data.cases.filter(item => item.locale === locale && item.source === source)
    return `${group.reduce((sum, item) => sum + item.correct, 0)}/${group.reduce((sum, item) => sum + item.expected, 0)}`
  }
  const lines = ['# Submission document extraction evaluation', '', status, '',
    `- Model: ${data.model}`, ...(data.digest ? [`- Digest: ${data.digest}`] : []), `- Prompt version: ${data.promptVersion}`,
    `- Correct fields: ${data.correct}/${data.expected} (${percent})`, '- Required reference field accuracy: 85%', '',
    '| Source | English | Turkish |', '| --- | ---: | ---: |',
    `| PDF | ${counts('en', 'pdf')} | ${counts('tr', 'pdf')} |`, `| Scan | ${counts('en', 'scan')} | ${counts('tr', 'scan')} |`, '',
    '| Case | Language | Source | Correct fields | Error |', '| --- | --- | --- | ---: | --- |',
    ...data.cases.map(item => `| ${item.id} | ${item.locale} | ${item.source} | ${item.correct}/${item.expected} | ${item.error ?? '—'} |`), '',
  ]
  return { markdown: lines.join('\n'), passed }
}
