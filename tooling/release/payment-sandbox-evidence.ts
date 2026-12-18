import { readFileSync } from 'node:fs'
import { v } from '@oxog/vld'

const commit = v.string().regex(/^[0-9a-f]{40}$/u)
const minor = v.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const httpStatus = v.number().int().min(100).max(599)
const currency = v.enum(['EUR', 'TRY'])
const report = v.strictObject({
  provider: v.enum(['stripe', 'iyzico']), mode: v.literal('sandbox'), headSha: commit, sourceClean: v.boolean(),
  completedAt: v.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u),
  unpaidStatus: httpStatus, changedPriceStatus: httpStatus, storedResponses: v.number().int().nonnegative(),
  payment: v.strictObject({ amountMinor: minor, currency, refundedMinor: minor, status: v.string() }),
  refunds: v.array(v.strictObject({ amountMinor: minor, currency, status: v.string() })).length(2),
})

const cases = { stripe: { amount: 500, currency: 'EUR' }, iyzico: { amount: 525, currency: 'TRY' } } as const
type Provider = keyof typeof cases

export function inspectPaymentSandboxEvidence(input: unknown, provider: Provider, candidate: string) {
  const expectedCommit = commit.parse(candidate)
  const parsed = report.safeParse(input)
  if (!parsed.success) return { state: 'invalid' as const }
  const evidence = parsed.data
  if (evidence.provider !== provider || evidence.headSha !== expectedCommit || !evidence.sourceClean) return { state: 'mismatch' as const }
  const expected = cases[provider]
  const { payment, refunds, storedResponses, unpaidStatus, changedPriceStatus } = evidence
  if (unpaidStatus !== 402 || changedPriceStatus !== 402 || storedResponses !== 1 ||
    payment.status !== 'refunded' || payment.amountMinor !== expected.amount || payment.currency !== expected.currency ||
    payment.refundedMinor !== payment.amountMinor || refunds.some(refund => refund.currency !== payment.currency || refund.status !== 'succeeded') ||
    refunds[0]?.amountMinor !== 125 || refunds[1]?.amountMinor !== expected.amount - 125) return { state: 'failed' as const }
  return { state: 'passed' as const, provider, payment, refunds, storedResponses, completedAt: evidence.completedAt }
}

if (import.meta.main) {
  const [candidate, stripe, iyzico, ...extra] = process.argv.slice(2)
  if (!candidate || !stripe || !iyzico || extra.length) throw new Error('Usage: node tooling/release/payment-sandbox-evidence.ts COMMIT STRIPE_JSON IYZICO_JSON')
  const headSha = commit.parse(candidate)
  function read(file: string, provider: Provider) {
    try { return inspectPaymentSandboxEvidence(JSON.parse(readFileSync(file, 'utf8')), provider, headSha) } catch (error) {
      const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
      return { state: missing ? 'missing' as const : 'invalid' as const }
    }
  }
  const checks = { stripe: read(stripe, 'stripe'), iyzico: read(iyzico, 'iyzico') }
  const passed = Object.values(checks).every(check => check.state === 'passed')
  process.stdout.write(JSON.stringify({ headSha, passed, checks }, null, 2) + '\n')
  if (!passed) process.exitCode = 1
}
