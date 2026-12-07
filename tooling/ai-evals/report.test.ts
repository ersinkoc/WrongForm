import { expect, test } from 'vitest'
import { recordedBuilderReport } from './report.ts'
import { recordedAggregateReport } from './aggregate-report.ts'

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
  const rendered = recordedAggregateReport({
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
