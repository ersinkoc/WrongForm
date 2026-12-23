import { readFileSync } from 'node:fs'
import { v } from '@oxog/vld'

const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const duration = v.number().positive().max(Number.MAX_VALUE)
const count = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const timings = v.array(duration).length(20)
const incomplete = v.union([
  v.object({ mode: v.enum(['full', 'regression']), status: v.literal('seeding') }),
  v.object({ mode: v.enum(['full', 'regression', 'smoke']), status: v.literal('insufficient-disk') }),
])
const evidence = v.strictObject({
  mode: v.enum(['full', 'regression', 'smoke']), status: v.literal('measured'), headSha: commit.exactOptional(), sourceClean: v.boolean().exactOptional(),
  organizations: count, versions: count, responses: count, measuredFormResponses: count,
  postgres: v.string().min(1), databaseBytes: count,
  p95Ms: v.strictObject({ first: duration, continuation: duration }),
  samplesMs: v.strictObject({ first: timings, continuation: timings }),
})
const expected = {
  full: { organizations: 1_000, versions: 100_000, responses: 50_000_000, measuredFormResponses: 1_000_000 },
  regression: { organizations: 1_000, versions: 100_000, responses: 10_000_000, measuredFormResponses: 1_000_000 },
  smoke: { organizations: 4, versions: 12, responses: 40_000, measuredFormResponses: 10_000 },
} as const

/** The recorded 50 million response rehearsal that a smaller candidate regression run builds on. */
export function recordedFullCapacity(): unknown {
  return JSON.parse(readFileSync(new URL('../../docs/operations/evidence/shared-installation-capacity-932a6a53.json', import.meta.url), 'utf8'))
}

function measuredFullScale(recorded: unknown, candidate: string): boolean {
  const result = inspectCapacityEvidence(recorded, candidate)
  return 'mode' in result && result.mode === 'full' && result.state !== 'failed'
}

export function inspectCapacityEvidence(input: unknown, candidate: string, recordedFull?: unknown) {
  const expectedCommit = commit.parse(candidate)
  if (incomplete.safeParse(input).success) return { state: 'incomplete' as const }
  const report = evidence.safeParse(input)
  const invalid = { state: 'invalid' as const }
  if (!report.success) return invalid
  const { mode, headSha, sourceClean, organizations, versions, responses, measuredFormResponses, postgres, databaseBytes, samplesMs } = report.data
  const size = expected[mode]
  if (organizations !== size.organizations || versions !== size.versions || responses !== size.responses ||
    measuredFormResponses !== size.measuredFormResponses) return invalid
  const p95 = (values: readonly number[]) => values.toSorted((a, b) => a - b)[18] ?? Number.POSITIVE_INFINITY
  const p95Ms = { first: p95(samplesMs.first), continuation: p95(samplesMs.continuation) }
  if (p95Ms.first !== report.data.p95Ms.first || p95Ms.continuation !== report.data.p95Ms.continuation) return invalid
  const measurement = { mode, headSha, sourceClean, organizations, versions, responses, measuredFormResponses, postgres, databaseBytes, p95Ms }
  if (p95Ms.first >= 500 || p95Ms.continuation >= 500) return { ...measurement, state: 'failed' as const }
  if (!headSha || sourceClean !== true) return { ...measurement, state: 'unbound' as const }
  if (headSha !== expectedCommit) return { ...measurement, state: 'mismatch' as const }
  const accepted = mode === 'full' || (mode === 'regression' && measuredFullScale(recordedFull, expectedCommit))
  return { ...measurement, state: accepted ? 'passed' as const : 'partial' as const }
}

if (import.meta.main) {
  const [file, candidate, ...extra] = process.argv.slice(2)
  if (!file || !candidate || extra.length) throw new Error('Usage: node tooling/release/capacity-evidence.ts REPORT_JSON COMMIT')
  const result = inspectCapacityEvidence(JSON.parse(readFileSync(file, 'utf8')), candidate, recordedFullCapacity())
  process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  if (result.state !== 'passed') process.exitCode = 1
}
