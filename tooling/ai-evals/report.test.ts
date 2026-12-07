import { expect, test } from 'vitest'
import { localBuilderReport, recordedBuilderReport } from './report.ts'
import { aggregateEvaluationReport } from './aggregate-report.ts'

test('writes the same recorded totals and case outcomes as the JSON artifact', () => {
  const rendered = recordedBuilderReport({
    schemaVersion: 1,
    scripted: {
      total: 3, first: 1, withinThree: 2,
      cases: [
        { id: 'contact', attempts: 1, result: 'matched' },
        { id: 'receipt', attempts: 2, result: 'matched' },
        { id: 'invitation', attempts: 3, result: 'expectation_missed' },
      ],
    },
    reference: { status: 'not_configured' },
  })
  expect(rendered).toContain('| Matched on first attempt | 1 |')
  expect(rendered).toContain('| Matched within three attempts | 2 |')
  expect(rendered).toContain('| Missed or failed | 1 |')
  expect(rendered).toContain('| invitation | 3 | Missed expectation |')
  expect(() => recordedBuilderReport({ schemaVersion: 2 })).toThrow()
})


test('reports recorded aggregate outcomes without asserting reference model accuracy', () => {
  const { markdown: rendered } = aggregateEvaluationReport({
    feature: 'data.ask', mode: 'recorded', model: 'recorded', reference: { status: 'not_configured', minimumMatchRate: 0.85, maximumLeaks: 0 },
    attempted: 2, matched: 1, leaks: 1,
    cases: [
      { id: 'grouped', matched: true, leaked: false, modelCalls: 2, status: 200 },
      { id: 'invalid', matched: false, leaked: true, modelCalls: 1, status: 422, problem: 'validation.submission_aggregate' },
    ],
  })
  expect(rendered).toContain('| Matching aggregate tables | 1 |')
  expect(rendered).toContain('| Provider inputs with a privacy marker | 1 |')
  expect(rendered).toContain('Reference model accuracy was not measured.')
  expect(rendered).toContain('| invalid | 422 validation.submission_aggregate | 1 | Mismatch | Marker detected |')
})

test('reports actual local reference thresholds, including insufficient accuracy and any detected marker', () => {
  function reference(matched: number, leaks: number) {
    return {
      feature: 'data.ask', mode: 'reference', model: 'ollama:qwen3:4b-instruct',
      reference: { status: 'measured', minimumMatchRate: 0.85, maximumLeaks: 0, digest: 'c'.repeat(64) },
      attempted: 60, matched, leaks,
      cases: Array.from({ length: 60 }, (_, index) => ({ id: `query-${index}`, matched: index < matched, leaked: index < leaks, modelCalls: 2, status: 200 })),
    }
  }
  const success = aggregateEvaluationReport(reference(51, 0))
  expect(success.passed).toBe(true)
  expect(success.markdown).toContain('Reference threshold passed. Required 85% matching tables and 0 privacy leaks.')
  expect(success.markdown).toContain('ollama:qwen3:4b-instruct')
  expect(aggregateEvaluationReport(reference(50, 0))).toMatchObject({ passed: false })
  const diagnostic = reference(59, 0)
  const cases = diagnostic.cases.map(item => item.matched ? item : { ...item, difference: 'dimensions' })
  expect(aggregateEvaluationReport({ ...diagnostic, cases }).markdown).toContain('Mismatch (different dimensions)')
  const measured = cases.map(item => ({ ...item, measureMatched: item.matched }))
  const measureReport = aggregateEvaluationReport({ ...diagnostic, cases: measured }).markdown
  expect(measureReport).toContain('| Matching model measures | 59/60 |')
  expect(measureReport).toContain('Mismatch (different dimensions, different model measure)')
  expect(aggregateEvaluationReport(reference(60, 1))).toMatchObject({ passed: false })
  expect(() => aggregateEvaluationReport({ ...reference(60, 0), matched: 59 })).toThrow()
})

test('requires 95% valid builder proposals and 85% expected behavior across both features', () => {
  function result(valid: number, matched: number) {
    const cases = Array.from({ length: 60 }, (_, index) => ({ id: `case-${index}`, attempts: 2,
      feature: index < 30 ? 'builder.generate' : 'builder.edit',
      result: index < matched ? 'matched' : index < valid ? 'expectation_missed' : 'rejected',
    }))
    return { schemaVersion: 1, reference: { status: 'measured', mode: 'local', model: 'ollama:sample', digest: 'c'.repeat(64),
      total: cases.length, valid, matched, thresholdsMet: valid >= 57 && matched >= 51, cases } }
  }
  expect(localBuilderReport(result(57, 51))).toMatchObject({ passed: true })
  expect(localBuilderReport(result(56, 51))).toMatchObject({ passed: false })
  expect(localBuilderReport(result(57, 50))).toMatchObject({ passed: false })
  expect(localBuilderReport(result(57, 51)).markdown).toContain('| case-30 | builder.edit | 2 | Matched |')
})
