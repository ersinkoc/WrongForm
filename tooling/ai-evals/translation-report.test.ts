import { expect, test } from 'vitest'
import { translationFixtures, translationLocales } from './datasets/translation/cases.ts'
import { referenceTranslationReport } from './translation-report.ts'

const report = {
  feature: 'builder.translate', mode: 'reference', model: 'ollama:sample', digest: '0'.repeat(64), sourceCount: 300, modelCalls: 9,
  rows: translationFixtures.flatMap(({ id }) => translationLocales.map(locale => ({
    id, locale, received: true, interpolationPreserved: true, linksPreserved: true, lengthWarning: false,
  }))),
}

test('requires complete reference coverage and counts rejected batches as missing', () => {
  expect(referenceTranslationReport(report)).toMatchObject({ passed: true })
  const [first, ...rest] = report.rows
  const missing = { ...first, received: false, interpolationPreserved: false, linksPreserved: false, error: 'ai.proposal_invalid' }
  expect(referenceTranslationReport({ ...report, rows: [missing, ...rest] })).toMatchObject({ passed: false })
  expect(referenceTranslationReport({ ...report, rows: [missing, ...rest] }).markdown).toContain('| Total | 900 | 899 | 899 | 899 | 0 |')
  expect(() => referenceTranslationReport({ ...report, rows: rest })).toThrow()
})
