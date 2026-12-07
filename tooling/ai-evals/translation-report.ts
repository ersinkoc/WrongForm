import { v } from '@oxog/vld'

const report = v.strictObject({
  feature: v.literal('builder.translate'), mode: v.literal('recorded'), sourceCount: v.number().int().positive(),
  modelCalls: v.number().int().positive(), rows: v.array(v.strictObject({
    id: v.string().regex(/^[a-z0-9-]+$/u), locale: v.enum(['tr', 'de', 'fr']),
    interpolationPreserved: v.boolean(), linksPreserved: v.boolean(), lengthWarning: v.boolean(),
  })),
}).refine(({ sourceCount, rows }) => rows.length === sourceCount * 3 && new Set(rows.map(({ id }) => id)).size === sourceCount
  && new Set(rows.map(({ id, locale }) => JSON.stringify([id, locale]))).size === rows.length, 'Expected one row per source and target language.')

export function recordedTranslationReport(raw: unknown) {
  const { sourceCount, modelCalls, rows } = report.parse(raw)
  const totals = (items: typeof rows) => [items.length, items.filter(row => row.interpolationPreserved).length,
    items.filter(row => row.linksPreserved).length, items.filter(row => row.lengthWarning).length]
  return [
    '# Form translation evaluation',
    '',
    `Recorded model replies over ${sourceCount} synthetic source texts and ${modelCalls} requests. No provider network was used.`,
    '',
    '| Language | Texts | Interpolations preserved | Links preserved | Length warnings |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...(['tr', 'de', 'fr'] as const).map(locale => `| ${locale} | ${totals(rows.filter(row => row.locale === locale)).join(' | ')} |`),
    `| Total | ${totals(rows).join(' | ')} |`,
    '',
    'Length warnings indicate fewer than half or more than one and a half times the source text’s Unicode character count.',
    '',
  ].join('\n')
}

const referenceReport = v.strictObject({
  feature: v.literal('builder.translate'), mode: v.literal('reference'), model: v.string().regex(/^ollama:[A-Za-z0-9][A-Za-z0-9._:/-]{0,239}$/u),
  digest: v.string().regex(/^[a-f0-9]{64}$/u), sourceCount: v.literal(300), modelCalls: v.number().int().nonnegative(),
  batchRows: v.number().int().min(1).max(100).exactOptional(),
  rows: v.array(v.strictObject({ id: v.string().regex(/^[a-z0-9-]+$/u), locale: v.enum(['tr', 'de', 'fr']), received: v.boolean(),
    interpolationPreserved: v.boolean(), linksPreserved: v.boolean(), lengthWarning: v.boolean(),
    error: v.string().regex(/^[a-z][a-z0-9_.]*$/u).exactOptional(), })).min(900).max(900),
}).refine(({ rows }) => new Set(rows.map(({ id }) => id)).size === 300 && new Set(rows.map(({ id, locale }) => `${id}:${locale}`)).size === 900
  && rows.every(item => item.received ? !item.error : !item.interpolationPreserved && !item.linksPreserved && !item.lengthWarning),
'Expected one measurement per source and target language.')

export function referenceTranslationReport(raw: unknown) {
  const { model, digest, modelCalls, batchRows, rows } = referenceReport.parse(raw)
  const passed = rows.every(row => row.received && row.interpolationPreserved && row.linksPreserved)
  const totals = (items: typeof rows) => [items.length, items.filter(row => row.received).length,
    items.filter(row => row.interpolationPreserved).length, items.filter(row => row.linksPreserved).length, items.filter(row => row.lengthWarning).length]
  return { passed, markdown: [
    '# Form translation reference evaluation', '', `Model ${model} (sha256:${digest}) made ${modelCalls} requests on the synthetic corpus.`,
    ...(batchRows ? [`Maximum source texts per batch: ${batchRows}.`] : []), '',
    '| Language | Texts | Received | Interpolations preserved | Links preserved | Length warnings |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...(['tr', 'de', 'fr'] as const).map(locale => `| ${locale} | ${totals(rows.filter(row => row.locale === locale)).join(' | ')} |`),
    `| Total | ${totals(rows).join(' | ')} |`, '',
    'The gate requires complete coverage and 100% preservation of interpolation expressions and link targets.', '',
  ].join('\n') }
}
