import { v } from '@oxog/vld'

const count = v.number().int().min(0)
const status = v.number().int().min(100).max(599)
const reportSchema = v.strictObject({
  feature: v.literal('template.generate'), mode: v.enum(['recorded', 'reference']),
  model: v.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u),
  digest: v.string().regex(/^[a-f0-9]{64}$/u).exactOptional(),
  passed: count, attempts: count,
  outcomes: v.array(v.strictObject({
    id: v.string().regex(/^[a-z0-9][a-z0-9-]*$/u), proposal: status, preview: status.nullable(), pages: count, visibleText: v.boolean(),
    problem: v.string().regex(/^[a-z0-9_.]+$/u).exactOptional(),
  })).length(10),
})

export function pdfTemplateEvaluationReport(input: unknown) {
  const { mode, model, digest, attempts, passed, outcomes } = reportSchema.parse(input)
  const printed = outcomes.filter(item => item.proposal === 200 && item.preview === 200 && item.pages > 0 && item.visibleText).length
  if (attempts !== outcomes.length || passed !== printed || new Set(outcomes.map(item => item.id)).size !== attempts
    || (mode === 'reference' && (digest === undefined || !model.startsWith('ollama:')))
    || (mode === 'recorded' && (digest !== undefined || model !== 'recorded'))) throw new Error('The PDF evaluation report is inconsistent')
  const complete = printed === attempts
  return { passed: complete, markdown: [
    '# PDF template generation evaluation',
    '',
    mode === 'recorded' ? 'Mode: recorded responses through Chromium.' : `Mode: local reference model \`${model}\`. Model digest \`${digest}\`.`,
    '',
    `Rendered ${printed} of ${attempts} layouts with readable text. All ten must render.`,
    '',
    '| Case | Proposal HTTP | Preview HTTP | Pages | Text |',
    '| --- | ---: | ---: | ---: | --- |',
    ...outcomes.map(item => `| ${item.id} | ${item.proposal}${item.preview === null && item.problem ? ' ' + item.problem : ''} | ${item.preview ?? '—'}${item.preview !== null && item.problem ? ' ' + item.problem : ''} | ${item.pages} | ${item.visibleText ? 'Present' : 'Missing'} |`),
    '',
  ].join('\n') }
}
