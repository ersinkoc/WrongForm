import { expect, test } from 'vitest'
import { inspectPaymentSandboxEvidence } from './payment-sandbox-evidence.ts'

const candidate = 'a'.repeat(40)

function fixture(provider: 'stripe' | 'iyzico') {
  const [amountMinor, currency] = provider === 'stripe' ? [500, 'EUR'] as const : [525, 'TRY'] as const
  return {
    provider, mode: 'sandbox', headSha: candidate, sourceClean: true, completedAt: '2026-03-16T08:30:12.000Z',
    storedResponses: 1, unpaidStatus: 402, changedPriceStatus: 402,
    payment: { amountMinor, currency, refundedMinor: amountMinor, status: 'refunded' },
    refunds: [125, amountMinor - 125].map(amountMinor => ({ amountMinor, currency, status: 'succeeded' })),
  }
}

test('requires a clean candidate sandbox report for each named provider', () => {
  const stripe = fixture('stripe')
  expect(inspectPaymentSandboxEvidence(stripe, 'stripe', candidate)).toMatchObject({ state: 'passed', provider: 'stripe' })
  expect(inspectPaymentSandboxEvidence(fixture('iyzico'), 'iyzico', candidate)).toMatchObject({ state: 'passed', provider: 'iyzico' })
  expect(inspectPaymentSandboxEvidence(stripe, 'iyzico', candidate)).toEqual({ state: 'mismatch' })
  expect(inspectPaymentSandboxEvidence(stripe, 'stripe', 'b'.repeat(40))).toEqual({ state: 'mismatch' })
  expect(inspectPaymentSandboxEvidence({ ...stripe, sourceClean: false }, 'stripe', candidate)).toEqual({ state: 'mismatch' })
  expect(inspectPaymentSandboxEvidence({ ...stripe, mode: 'recorded' }, 'stripe', candidate)).toEqual({ state: 'invalid' })
})

test('requires one stored response, refusal statuses and exact confirmed refunds without checkout data', () => {
  const iyzico = fixture('iyzico')
  for (const result of [{ ...iyzico, unpaidStatus: 200 }, { ...iyzico, storedResponses: 2 },
    { ...iyzico, payment: { ...iyzico.payment, refundedMinor: 125 } },
    { ...iyzico, refunds: iyzico.refunds.map(refund => ({ ...refund, status: 'pending' })) },
    { ...iyzico, refunds: iyzico.refunds.map(refund => ({ ...refund, currency: 'EUR' })) }]) {
    expect(inspectPaymentSandboxEvidence(result, 'iyzico', candidate)).toEqual({ state: 'failed' })
  }
  expect(inspectPaymentSandboxEvidence({ ...iyzico, checkoutUrl: 'fixture' }, 'iyzico', candidate)).toEqual({ state: 'invalid' })
})
