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
