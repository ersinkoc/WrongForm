import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'

const fixtureOrigin = 'http://wrongform-fixture:3000'
const endpoints = 8
const reportSchema = v.object({
  '@programName': v.literal('ZAP'),
  site: v.array(v.object({
    '@name': v.literal(fixtureOrigin),
    alerts: v.array(v.object({ pluginid: v.string().regex(/^\d+$/u), riskcode: v.enum(['0', '1', '2', '3']) })),
  })).max(1),
  insights: v.array(v.object({ site: v.string(), key: v.string(), statistic: v.string() })),
})

export function verifyPassiveBaselineReport(input: unknown) {
  const { site, insights } = reportSchema.parse(input)
  const coverage = insights.filter(entry => entry.site === fixtureOrigin)
  for (const [key, expected, description] of [
    ['insight.endpoint.total', String(endpoints), `${endpoints} observed endpoints`],
    ['insight.endpoint.method.GET', '100', '100% GET'],
  ]) {
    const records = coverage.filter(entry => entry.key === key)
    if (records.length !== 1 || records[0]?.statistic !== expected) {
      throw new Error(`Passive baseline report must show ${description} for ${fixtureOrigin}`)
    }
  }

  const alerts = site.flatMap(entry => entry.alerts)
  const elevated = alerts.filter(alert => alert.riskcode === '2' || alert.riskcode === '3')
  if (elevated.length > 0) {
    const rules = elevated.map(alert => `${alert.pluginid} (${alert.riskcode === '3' ? 'high' : 'medium'})`)
    throw new Error(`Passive baseline report contains elevated risks: ${rules.join(', ')}`)
  }
  return {
    endpoints,
    informational: alerts.filter(alert => alert.riskcode === '0').length,
    low: alerts.filter(alert => alert.riskcode === '1').length,
  }
}

if (import.meta.main) {
  const [, , path] = process.argv
  if (!path) throw new Error('Usage: node tooling/security/passive-baseline-report.ts REPORT_JSON')
  const report: unknown = JSON.parse(await readFile(path, 'utf8'))
  const { endpoints, informational, low } = verifyPassiveBaselineReport(report)
  process.stdout.write(`Passive baseline verified for ${endpoints} GET endpoints. Low alerts: ${low}. Informational alerts: ${informational}.\n`)
}
