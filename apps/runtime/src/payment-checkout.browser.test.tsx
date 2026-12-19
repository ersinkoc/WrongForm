import { v } from '@oxog/vld'
import { createRuntimeRegistry } from '@wrongform/renderer'
import type { RespondentBootstrap } from '@wrongform/sdk'
import { Input } from '@wrongform/ui'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { applyPublishedLocale, loadPublishedForm, PublishedFields } from './published-form.js'

const session = { id: 'rs_' + '1'.repeat(26), token: 'browser-session-proof', hasSavedDraft: false }
const intent = 'pmt_' + '2'.repeat(26)
const providerUrl = 'https://checkout.stripe.com/c/pay/cs_test_browser'
const now = new Date().toISOString()
const expiry = new Date(Date.now() + 60_000).toISOString()

const bootstrap: RespondentBootstrap = {
  session: { id: session.id, nowAnchor: now, timezone: 'UTC', locale: 'en', expiresAt: expiry },
  form: { id: 'frm_' + '1'.repeat(26), versionId: 'fv_' + '1'.repeat(26), version: 1, title: 'Application form', schema: {
    schemaVersion: 1,
    settings: { defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
      limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
    pages: [{ id: 'pg_11111111111111111111111111', children: [] }], nodes: {}, variables: [], plugins: {},
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  } },
  registry: { plugins: [] },
  theme: {}, messages: {}, verified: {}, initialValues: {}, lockedKeys: [], linkContext: { prefill: {}, url: {} },
}

test.each(['redirect', 'verify', 'expires on return', 'expires in place'] as const)('can verify with the original session and payment ID (%s)', async kind => {
  const checkout = {
    paymentIntentId: intent, client: kind === 'verify' ? { kind } : { kind: 'redirect', url: providerUrl },
    expiresAt: kind === 'verify' ? new Date(0).toISOString() : expiry,
    quote: { fieldId: 'nd_01', fieldPath: ['fee'], provider: 'payment-stripe/checkout', mode: 'capture',
      amountMinor: 1250, currency: 'USD', description: 'Application fee' },
  }
  const submissions: unknown[] = []
  const keys: (string | null)[] = []
  let completePaymentCheck = () => {}
  const paymentCheck = new Promise<void>(resolve => { completePaymentCheck = resolve })
  const send = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url)
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer ' + session.token)
    const body = JSON.parse(String(init?.body))
    if (path === `/api/public/v1/sessions/${session.id}/payments/intent`) {
      expect(body).toEqual({ values: {}, recoverCompleted: true })
      return Response.json(checkout)
    }
    expect(path).toBe(`/api/public/v1/sessions/${session.id}/submit`)
    submissions.push(body)
    keys.push(headers.get('Idempotency-Key'))
    if (submissions.length === 2) await paymentCheck
    if (submissions.length < 3) return Response.json({ code: 'payment.required' }, { status: 402 })
    return Response.json({ submissionId: 'sub_' + '3'.repeat(26), number: 1,
      confirmation: { kind: 'message', title: 'Response received', body: 'Thank you', showPdfDownload: false, showEditLink: false } })
  })
  const host = document.createElement('div')
  const importMap = document.createElement('script')
  importMap.type = 'importmap'
  importMap.textContent = '{"imports":{},"integrity":{}}'
  document.head.append(importMap)
  const root = createRoot(host)
  host.addEventListener('click', event => { if (event.target instanceof HTMLAnchorElement) event.preventDefault() })
  document.body.append(host)
  vi.stubGlobal('fetch', send)
  if (kind === 'expires in place') vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  try {
    const form = await loadPublishedForm(bootstrap)
    flushSync(() => root.render(<PublishedFields form={form} title="Application form" languageControl={null} session={session} onVerified={() => {}} />))
    await page.getByRole('button', { name: 'Send response', exact: true }).click()
    await expect.element(page.getByRole('heading', { name: 'Review payment' })).toBeVisible()
    await expect.element(page.getByText('$12.50')).toBeVisible()
    await expect.element(page.getByText('Application fee')).toBeVisible()
    const link = page.getByRole('link', { name: 'Open checkout' })
    const submit = page.getByRole('button', { name: 'Verify payment and send' })
    await expect.element(submit).toBeVisible()
    const back = page.getByRole('button', { name: 'Back to answers' })
    if (kind !== 'verify') {
      await expect.element(link).toHaveAttribute('href', providerUrl)
      await expect.element(link).toHaveAttribute('target', '_blank')
      await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer')
      await expect.element(back).toBeVisible()
    } else {
      await expect.element(link).not.toBeInTheDocument()
      await expect.element(back).not.toBeInTheDocument()
      await expect.element(page.getByText('Your payment was found. Verify it and send your response.')).toBeVisible()
    }
    if (kind === 'expires on return' || kind === 'expires in place') {
      const anchor = link.element() as HTMLAnchorElement
      anchor.focus()
      if (kind === 'expires on return') {
        const readClock = Date.now.bind(Date)
        const timeToDeadline = Date.parse(expiry) - readClock()
        vi.spyOn(Date, 'now').mockImplementation(() => readClock() + timeToDeadline)
        document.dispatchEvent(new Event('visibilitychange'))
      } else {
        vi.advanceTimersByTime(Date.parse(expiry) - Date.now())
        vi.useRealTimers()
      }
      await expect.element(link).not.toBeInTheDocument()
      await expect.element(page.getByRole('heading', { name: 'Review payment' })).toHaveFocus()
      await expect.element(page.getByRole('status')).toHaveTextContent('This checkout link has expired. If you already paid, verify your payment and send your response.')
    }
    expect(submissions).toHaveLength(1)
    await submit.click()
    if (kind === 'redirect') await expect.element(back).toBeDisabled()
    completePaymentCheck()
    await expect.element(page.getByRole('alert')).toHaveTextContent(kind === 'redirect'
      ? 'This payment is still unconfirmed. Complete checkout and try again.'
      : 'This payment is still unconfirmed. If you already paid, try verifying again.')
    if (kind === 'redirect') {
      await link.click()
      await expect.element(back).not.toBeInTheDocument()
    }
    await submit.click()
    await expect.element(page.getByRole('heading', { name: 'Response received' })).toBeVisible()
    expect(submissions).toEqual([
      expect.not.objectContaining({ paymentIntentId: expect.anything() }),
      expect.objectContaining({ paymentIntentId: intent }),
      expect.objectContaining({ paymentIntentId: intent }),
    ])
    expect(keys[0]).not.toBe(keys[1])
    expect(keys[1]).toBe(keys[2])
    expect(send.mock.calls).toHaveLength(4)
  } finally {
    completePaymentCheck()
    root.unmount()
    host.remove()
    importMap.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  }
})

async function loadPaymentForm(mode: 'single' | 'wizard') {
  const fieldId = `nd_${'4'.repeat(26)}` as const
  const firstPage = `pg_${'4'.repeat(26)}` as const
  const lastPage = `pg_${'5'.repeat(26)}` as const
  const originalSchema = bootstrap.form.schema
  const fixture: RespondentBootstrap = {
    ...bootstrap, form: { ...bootstrap.form, schema: {
      ...originalSchema, settings: { ...originalSchema.settings, mode },
      pages: [{ id: firstPage, children: [fieldId] }, ...(mode === 'wizard' ? [{ id: lastPage, children: [] }] : [])],
      nodes: { [fieldId]: { id: fieldId, kind: 'field', type: 'sample/input', typeVersion: 1,
        props: {}, layout: { span: 12 }, key: 'title', label: { en: 'Request title' } } },
    } },
  }
  const registry = await createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Text' } })
    context.fields.registerRenderer('input', ({ control, value, onChange }) => <Input {...control}
      value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.currentTarget.value)} />)
  } }])
  return applyPublishedLocale({ ...await loadPublishedForm(bootstrap), registry }, fixture)
}

test.each([
  ['single', 'verification'], ['wizard', 'verification'], ['single', 'preparation'], ['wizard', 'preparation'],
] as const)('corrects rejected answers in %s mode during checkout %s', async (mode, stage) => {
  const requests: { body: unknown; key: string | null }[] = []
  const checkouts: unknown[] = []
  const rejected = () => Response.json({ code: 'validation.payment_checkout_data',
    issues: [{ code: 'fixture.title', message: 'Use the updated request title.', path: ['title'] }] }, { status: 422 })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/payments/intent')) {
      checkouts.push(JSON.parse(String(init?.body)))
      if (stage === 'preparation' && checkouts.length === 1) return rejected()
      return Response.json({ paymentIntentId: intent, expiresAt: expiry,
        client: mode === 'wizard' ? { kind: 'verify' } : { kind: 'redirect', url: providerUrl },
        quote: { fieldId: 'nd_01', fieldPath: ['fee'], provider: 'payment-stripe/checkout', mode: 'capture',
          amountMinor: 1250, currency: 'USD', description: 'Application fee' } })
    }
    expect(String(url)).toBe(`/api/public/v1/sessions/${session.id}/submit`)
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe('Bearer ' + session.token)
    requests.push({ body: JSON.parse(String(init?.body)), key: headers.get('Idempotency-Key') })
    if (stage === 'verification' && requests.length === 2) return rejected()
    if (requests.length < 4) return Response.json({ code: 'payment.required' }, { status: 402 })
    return Response.json({ submissionId: 'sub_' + '3'.repeat(26), number: 1,
      confirmation: { kind: 'message', title: 'Response received', body: 'Thank you', showPdfDownload: false, showEditLink: false } })
  }))
  const host = document.createElement('div')
  const importMap = document.createElement('script')
  importMap.type = 'importmap'
  importMap.textContent = '{"imports":{},"integrity":{}}'
  document.head.append(importMap)
  document.body.append(host)
  const root = createRoot(host)
  host.addEventListener('click', event => { if (event.target instanceof HTMLAnchorElement) event.preventDefault() })
  try {
    const form = await loadPaymentForm(mode)
    flushSync(() => root.render(<PublishedFields form={form} title="Application form" languageControl={null} session={session} onVerified={() => {}} />))
    const field = page.getByRole('textbox', { name: 'Request title' })
    const next = page.getByRole('button', { name: 'Continue' })
    const send = page.getByRole('button', { name: 'Send response', exact: true })
    const verify = page.getByRole('button', { name: 'Verify payment and send' })
    await field.fill('Original request')
    if (mode === 'wizard') await next.click()
    await send.click()
    if (stage === 'verification') {
      if (mode === 'single') await page.getByRole('link', { name: 'Open checkout' }).click()
      await verify.click()
    }
    await expect.element(field).toBeVisible()
    await expect.element(field).toHaveFocus()
    await expect.element(page.getByText('Use the updated request title.', { exact: true })).toBeVisible()
    await field.fill('Updated request')
    if (mode === 'wizard') await next.click()
    if (stage === 'preparation') {
      expect(requests).toHaveLength(1)
      expect(checkouts).toHaveLength(1)
      await send.click()
    }
    await verify.click()
    const unconfirmed = stage === 'verification' ? 'The payment is still unconfirmed. Check your answers or try verifying again.'
      : mode === 'single' ? 'This payment is still unconfirmed. Complete checkout and try again.'
        : 'This payment is still unconfirmed. If you already paid, try verifying again.'
    await expect.element(page.getByRole('alert')).toHaveTextContent(unconfirmed)
    await verify.click()
    await expect.element(page.getByRole('heading', { name: 'Response received' })).toBeVisible()
    expect(checkouts).toEqual([
      { values: { title: 'Original request' }, recoverCompleted: true },
      ...(stage === 'preparation' ? [{ values: { title: 'Updated request' }, recoverCompleted: true }] : []),
    ])
    expect(requests.map(({ body }) => body)).toEqual([
      expect.objectContaining({ values: { title: 'Original request' } }),
      stage === 'preparation' ? expect.objectContaining({ values: { title: 'Updated request' } })
        : expect.objectContaining({ values: { title: 'Original request' }, paymentIntentId: intent }),
      expect.objectContaining({ values: { title: 'Updated request' }, paymentIntentId: intent }),
      expect.objectContaining({ values: { title: 'Updated request' }, paymentIntentId: intent }),
    ])
    expect(requests[0]?.body).not.toHaveProperty('paymentIntentId')
    if (stage === 'preparation') expect(requests[1]?.body).not.toHaveProperty('paymentIntentId')
    expect(requests[1]?.key).not.toBe(requests[0]?.key)
    expect(requests[2]?.key).not.toBe(requests[1]?.key)
    expect(requests[3]?.key).toBe(requests[2]?.key)
  } finally {
    root.unmount()
    host.remove()
    importMap.remove()
    vi.unstubAllGlobals()
  }
})

test.each(['unchanged', 'changed', 'renewed session'] as const)('resolves pending checkout with %s answers', async scenario => {
  const calls: { path: string; values: unknown; auth: string | null }[] = []
  let checkouts = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url).split('/').at(-1) ?? ''
    const body = JSON.parse(String(init?.body))
    const auth = new Headers(init?.headers).get('Authorization')
    calls.push({ path, values: body.values, auth })
    if (path === 'intent') {
      checkouts++
      if (checkouts === 1) return Response.json({ code: 'conflict.payment_pending' }, { status: 409 })
      if (scenario === 'changed') return Response.json({ code: 'conflict.payment_unavailable' }, { status: 409 })
      return Response.json({ paymentIntentId: intent, expiresAt: expiry, client: { kind: 'verify' },
        quote: { fieldId: 'nd_01', fieldPath: ['fee'], provider: 'payment-stripe/checkout', mode: 'capture',
          amountMinor: 1250, currency: 'USD', description: 'Application fee' } })
    }
    if (body.paymentIntentId !== intent) return Response.json({ code: 'payment.required' }, { status: 402 })
    return Response.json({ submissionId: 'sub_' + '3'.repeat(26), number: 1,
      confirmation: { kind: 'message', title: 'Response received', body: 'Thank you', showPdfDownload: false, showEditLink: false } })
  }))
  const host = document.createElement('div')
  const importMap = document.createElement('script')
  importMap.type = 'importmap'
  importMap.textContent = '{"imports":{},"integrity":{}}'
  document.head.append(importMap)
  document.body.append(host)
  const root = createRoot(host)
  try {
    const form = await loadPaymentForm('single')
    const render = (proof = session) => flushSync(() => root.render(<PublishedFields form={form}
      title="Application form" languageControl={null} session={proof} onVerified={() => {}} />))
    render()
    const field = page.getByRole('textbox', { name: 'Request title' })
    const send = page.getByRole('button', { name: 'Send response', exact: true })
    const retry = page.getByRole('button', { name: 'Try checkout again', exact: true })
    await field.fill('Original request')
    await send.click()
    await expect.element(retry).toBeEnabled()
    await expect.element(page.getByRole('status')).toHaveTextContent('Checkout is still being prepared. Wait a moment, then try again.')
    await expect.element(field).toHaveValue('Original request')
    expect(calls.map(call => call.path)).toEqual(['submit', 'intent'])

    if (scenario === 'changed') {
      await field.fill('Updated request')
      await expect.element(retry).not.toBeInTheDocument()
      await send.click()
      await expect.element(page.getByRole('alert')).toHaveTextContent('Checkout needs review. If you already paid, contact the form owner before trying to pay again.')
      await expect.element(field).toHaveValue('Updated request')
      expect(calls.slice(2).map(({ path, values }) => ({ path, values }))).toEqual([
        { path: 'submit', values: { title: 'Updated request' } }, { path: 'intent', values: { title: 'Updated request' } },
      ])
      return
    }

    if (scenario === 'renewed session') {
      render({ ...session, token: 'renewed-session-proof' })
      await expect.element(retry).not.toBeInTheDocument()
      await send.click()
    } else await retry.click()
    const verify = page.getByRole('button', { name: 'Verify payment and send' })
    await expect.element(verify).toBeEnabled()
    expect(calls.slice(2)).toEqual((scenario === 'unchanged' ? ['intent'] : ['submit', 'intent']).map(path => ({
      path, values: { title: 'Original request' }, auth: 'Bearer ' + (scenario === 'unchanged' ? session.token : 'renewed-session-proof'),
    })))
    await verify.click()
    await expect.element(page.getByRole('heading', { name: 'Response received' })).toBeVisible()
    expect(calls.at(-1)?.path).toBe('submit')
  } finally {
    root.unmount()
    host.remove()
    importMap.remove()
    vi.unstubAllGlobals()
  }
})
