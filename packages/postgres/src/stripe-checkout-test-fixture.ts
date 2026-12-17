import { expect } from 'vitest'

const sessionId = 'cs_test_wrongformAcceptance'
const intentId = 'pi_wrongformAcceptance'
const checkoutUrl = `https://checkout.stripe.com/c/pay/${sessionId}#recorded-sandbox`

export function recordedStripeCheckout() {
  let reference: string | null = null
  let paid = false
  let refunded = 0
  let refunds = 0
  function session() {
    return {
      id: sessionId, object: 'checkout.session', mode: 'payment', livemode: false, status: paid ? 'complete' : 'open',
      amount_total: 500, currency: 'eur', payment_status: paid ? 'paid' : 'unpaid', client_reference_id: reference,
      payment_intent: paid ? { id: intentId, object: 'payment_intent', status: 'succeeded', livemode: false,
        amount_received: 500, amount_capturable: 0, currency: 'eur',
        latest_charge: { object: 'charge', currency: 'eur', livemode: false, paid: true, captured: true,
          amount_captured: 500, amount_refunded: refunded, disputed: false },
      } : null,
    }
  }
  async function fetch(url: string, init?: RequestInit): Promise<Response> {
    const request = new URL(url)
    if (request.origin !== 'https://api.stripe.com') throw new Error('Unexpected origin in Stripe fixture')
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer sk_test_recordedWrongformCheckout')
    const body = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams()
    if (request.pathname === '/v1/checkout/sessions' && init?.method === 'POST') {
      expect(reference).toBeNull()
      reference = body.get('client_reference_id')
      expect(reference).toMatch(/^pmt_/u)
      expect(headers.get('Idempotency-Key')).toBe(reference)
      expect(body.get('line_items[0][price_data][unit_amount]')).toBe('500')
      expect(body.get('success_url')).toBe('https://checkout-fixture.example.test/payments/checkout/return')
      return Response.json({ ...session(), url: checkoutUrl, expires_at: Math.floor(Date.now() / 1000) + 3600 })
    }
    if (request.pathname === '/v1/checkout/sessions/' + sessionId) {
      expect(request.searchParams.get('expand[]')).toBe('payment_intent.latest_charge')
      return Response.json(session())
    }
    if (request.pathname === '/v1/refunds' && init?.method === 'POST') {
      expect(paid).toBe(true)
      expect(body.get('payment_intent')).toBe(intentId)
      expect(headers.get('Idempotency-Key')).toMatch(/^prf_/u)
      expect(headers.get('Idempotency-Key')).toBe(body.get('metadata[wrongform_refund_id]'))
      const units = Number(body.get('amount'))
      expect(units).toBe(refunds === 0 ? 125 : 375)
      refunded += units
      refunds++
      return Response.json({ id: 're_wrongformAcceptance' + refunds, object: 'refund',
        payment_intent: intentId, amount: units, currency: 'eur', status: 'succeeded' })
    }
    throw new Error('Unexpected request in Stripe fixture')
  }
  return { fetch, complete() { paid = true } }
}
