import { expect, test } from 'vitest'
import { recordedBuilderReport } from './report.ts'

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
