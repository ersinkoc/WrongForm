import { expect, test } from 'vitest'
import { loadCases } from './report.js'
import { evaluateScripted } from './scripted.js'

test('scores 30 distinct form requests through the real proposal validation loop', async () => {
  const cases = await loadCases()
  const report = await evaluateScripted(cases)
  expect(report).toMatchObject({ total: 30, first: 23, withinThree: 28, firstRate: 23 / 30, withinThreeRate: 28 / 30 })
  expect(report.cases.find(item => item.id === '04-spouse-name')).toMatchObject({ attempts: 2, result: 'matched' })
  expect(report.cases.find(item => item.id === '07-incident-severity')).toMatchObject({ attempts: 3, result: 'matched' })
  expect(report.cases.find(item => item.id === '25-delivery')).toMatchObject({ attempts: 3, result: 'rejected' })
  expect(report.cases.find(item => item.id === '30-material-return')).toMatchObject({
    attempts: 1, result: 'expectation_missed', details: ['serial: en label'],
  })
})
