import { v } from '@oxog/vld'
import { matchesPackagedAuthorizationInventory, requireAuthorizationMatrixEvidence, requireOperationEvidence } from '#security/authorization-evidence'
import { verifyPassiveBaselineReport } from '#security/passive-baseline-report'

const identity = v.object({ headSha: v.string().regex(/^[0-9a-f]{40}$/u), ciRunId: v.number().int().positive() })
const count = v.number().int().nonnegative()
const severity = v.enum(['info', 'low', 'moderate', 'high', 'critical'])
const advisoryReport = v.object({
  advisories: v.record(v.string(), v.object({ severity })),
  metadata: v.object({ vulnerabilities: v.object({ info: count, low: count, moderate: count, high: count, critical: count }) }),
})
const authorizationSummary = v.object({
  summary: v.object({ operations: count, withEvidence: count, withoutEvidence: count }),
})

export interface CandidateSecurityReports {
  readonly advisories?: unknown
  readonly passiveHttp?: unknown
  readonly authorization?: unknown
  readonly packagedOpenApi?: unknown
}

interface SecurityCheck {
  readonly state: 'passed' | 'failed' | 'missing' | 'invalid' | 'mismatch'
  readonly metrics?: Readonly<Record<string, number>>
}

export function verifySecurityEvidence(input: CandidateSecurityReports | undefined, candidate: string, runId: number | undefined) {
  function check(raw: unknown, verify: (report: unknown) => SecurityCheck): SecurityCheck {
    if (raw === undefined) return { state: 'missing' }
    const report = identity.safeParse(raw)
    if (!report.success) return { state: 'invalid' }
    if (report.data.headSha !== candidate || report.data.ciRunId !== runId) return { state: 'mismatch' }
    try { return verify(raw) } catch { return { state: 'failed' } }
  }

  const checks = {
    advisories: check(input?.advisories, raw => {
      const report = advisoryReport.safeParse(raw)
      if (!report.success) return { state: 'invalid' }
      const metrics = report.data.metadata.vulnerabilities
      const elevated = Object.values(report.data.advisories).some(({ severity: level }) =>
        level === 'moderate' || level === 'high' || level === 'critical')
      return { state: elevated || metrics.moderate + metrics.high + metrics.critical > 0 ? 'failed' : 'passed', metrics }
    }),
    passiveHttp: check(input?.passiveHttp, raw => ({ state: 'passed', metrics: verifyPassiveBaselineReport(raw) })),
    authorization: check(input?.authorization, raw => {
      if (input?.packagedOpenApi === undefined) return { state: 'missing' }
      const summary = authorizationSummary.safeParse(raw)
      if (!summary.success) return { state: 'invalid' }
      if (!matchesPackagedAuthorizationInventory(raw, input.packagedOpenApi)) return { state: 'mismatch' }
      requireOperationEvidence(raw)
      const operations = requireAuthorizationMatrixEvidence(raw)
      const { summary: totals } = summary.data
      const complete = totals.operations === operations && totals.withEvidence === operations && totals.withoutEvidence === 0
      return { state: complete ? 'passed' : 'invalid', metrics: { operations } }
    }),
  }
  return { passed: Object.values(checks).every(check => check.state === 'passed'), checks }
}
