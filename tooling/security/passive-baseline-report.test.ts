import { expect, test } from 'vitest'
import { verifyPassiveBaselineReport } from './passive-baseline-report.js'

const origin = 'http://wrongform-fixture:3000'
const report = {
  '@programName': 'ZAP',
  site: [{ '@name': origin, alerts: [{ pluginid: '10109', riskcode: '0' }, { pluginid: '10096', riskcode: '1' }] }],
  insights: [
    { site: '', key: 'insight.log.error', statistic: '0' },
    { site: origin, key: 'insight.endpoint.total', statistic: '8' },
    { site: origin, key: 'insight.endpoint.method.GET', statistic: '100' },
  ],
}

test('requires complete fixture coverage and reports low and informational alerts', () => {
  expect(verifyPassiveBaselineReport(report)).toEqual({ endpoints: 8, informational: 1, low: 1 })
  expect(verifyPassiveBaselineReport({ ...report, site: [] })).toEqual({ endpoints: 8, informational: 0, low: 0 })
})

test('rejects a missing, incomplete, duplicate, or unrelated coverage record', () => {
  expect(() => verifyPassiveBaselineReport({ ...report, insights: [] })).toThrow('8 observed endpoints')
  expect(() => verifyPassiveBaselineReport({ ...report, insights: report.insights.slice(0, 2) })).toThrow('100% GET')
  expect(() => verifyPassiveBaselineReport({ ...report, insights: [...report.insights, ...report.insights] })).toThrow('8 observed endpoints')
  expect(() => verifyPassiveBaselineReport({
    ...report, insights: report.insights.map(insight => ({ ...insight, site: 'http://unrelated.example.test' })),
  })).toThrow('8 observed endpoints')
  expect(() => verifyPassiveBaselineReport({
    ...report, site: [{ '@name': 'http://unrelated.example.test', alerts: [] }],
  })).toThrow()
})

test('rejects elevated risks and malformed alert data', () => {
  expect(() => verifyPassiveBaselineReport({
    ...report, site: [{ '@name': origin, alerts: [{ pluginid: '10020', riskcode: '2' }, { pluginid: '40012', riskcode: '3' }] }],
  })).toThrow('10020 (medium), 40012 (high)')
  expect(() => verifyPassiveBaselineReport({ ...report, site: [{ '@name': origin, alerts: [{ pluginid: '10020' }] }] })).toThrow()
  expect(() => verifyPassiveBaselineReport({ ...report, site: [{ '@name': origin, alerts: [{ pluginid: '10020', riskcode: '4' }] }] })).toThrow()
})
