import { writeFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { captureTestSource } from './test-source.js'

const payment = v.object({ amountMinor: v.number(), currency: v.string(), refundedMinor: v.number(), status: v.string() })
export const sandboxPaymentDetail = v.object({ payment })
export const sandboxRefundDetail = v.object({ amountMinor: v.number(), currency: v.string(), status: v.string() })

interface CheckoutResult {
  readonly unpaidStatus: number
  readonly changedPriceStatus: number
  readonly storedResponses: number
  readonly payment: v.infer<typeof payment>
  readonly refunds: readonly v.infer<typeof sandboxRefundDetail>[]
}

export function prepareSandboxReport(provider: 'stripe' | 'iyzico', path = process.env.WRONGFORM_PAYMENT_SANDBOX_REPORT) {
  if (!path) return
  const started = captureTestSource()
  return async (result: CheckoutResult) => {
    const end = captureTestSource()
    const { unpaidStatus, changedPriceStatus, storedResponses, payment, refunds } = result
    const contents = { provider, mode: 'sandbox', headSha: started.headSha,
      sourceClean: started.clean && end.clean && started.headSha === end.headSha, completedAt: new Date().toISOString(),
      unpaidStatus, changedPriceStatus, storedResponses, payment: sandboxPaymentDetail.shape.payment.parse(payment),
      refunds: v.array(sandboxRefundDetail).parse(refunds) }
    await writeFile(path, JSON.stringify(contents, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  }
}
