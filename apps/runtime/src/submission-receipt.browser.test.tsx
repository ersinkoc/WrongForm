import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { createRuntimeTranslation } from './runtime-messages.js'
import { SubmissionReceipt } from './submission-receipt.js'

const session = { id: 'rs_' + '1'.repeat(26), token: 'fixture-session-token', hasSavedDraft: false }
const submissionId = 'sub_' + '2'.repeat(26)
const receipt = { submissionId, number: 7, confirmation: {
  kind: 'message', title: 'Thank you', body: 'We received the request.', showPdfDownload: true, showEditLink: false,
} } as const
const t = createRuntimeTranslation('en', new Map(), {})

test('loads the ready receipt with the current session and downloads it on click', async () => {
  const path = `/api/public/v1/sessions/${session.id}/receipts/${submissionId}/document`
  const download = path + '/download'
  const grant = 'exp=1800000000&sig=document-signature'
  let requests = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + session.token)
    if (url === download) {
      expect(new Headers(init?.headers).get('x-wf-receipt-grant')).toBe(grant)
      return new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } })
    }
    expect(url).toBe(path)
    expect(new Headers(init?.headers).get('x-wf-receipt-transport')).toBe('header')
    requests += 1
    if (requests === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    if (requests === 2) return Response.json({ status: 'queued' })
    return Response.json({ status: 'ready', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), filename: 'request-7.pdf', url: download + '#' + grant })
  })
  const clicked = vi.fn()
  const action = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicked(this.href, this.download)
  })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', fetch)
  try {
    flushSync(() => root.render(<SubmissionReceipt receipt={{ ...receipt, receiptPdf: true }} session={session} t={t} />))
    await expect.element(page.getByRole('heading', { name: 'Thank you' })).toBeVisible()
    await expect.element(page.getByText('Response number 7')).toBeVisible()
    await page.getByRole('button', { name: 'Check PDF status' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Preparing your PDF…')
    const button = page.getByRole('button', { name: 'Download PDF', exact: true })
    await expect.element(button).toBeEnabled()
    expect(fetch).not.toHaveBeenCalledWith(download, expect.anything())
    await button.click()
    await expect.poll(() => clicked.mock.calls).toEqual([[expect.stringMatching(/^blob:/u), 'request-7.pdf']])
    expect(fetch).toHaveBeenCalledWith(download, expect.anything())
    expect(requests).toBe(3)
  } finally { root.unmount(); host.remove(); action.mockRestore(); vi.unstubAllGlobals() }
})

test('renders confirmation text and keeps the tracking proof in the link fragment', async () => {
  const title = 'Thank you <em>this month</em>'
  const body = 'Received <strong>as text</strong>.'
  const trackingToken = 'A'.repeat(43) + '.' + 'B'.repeat(43)
  const message = { ...receipt, trackingToken, confirmation: { ...receipt.confirmation, title, body } }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  try {
    flushSync(() => root.render(<SubmissionReceipt receipt={message} session={session} t={t} />))
    await expect.element(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect.element(page.getByText(body, { exact: true })).toBeVisible()
    await expect.element(page.getByRole('link')).toHaveAttribute('href', '/s/status#' + trackingToken)
    expect(host.querySelector('section strong, section em')).toBeNull()
    expect(page.getByRole('button', { name: 'Download PDF', exact: true }).elements()).toHaveLength(0)
    expect(fetch).not.toHaveBeenCalled()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('opens the receipt editor with a form body only when editing is offered', async () => {
  const editToken = 'A'.repeat(43)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const submit = vi.fn((event: Event) => event.preventDefault())
  host.addEventListener('submit', submit)
  const button = page.getByRole('button', { name: 'Edit your response' })
  try {
    flushSync(() => root.render(<SubmissionReceipt receipt={{ ...receipt, editToken }} session={session} t={t} />))
    await expect.element(button).not.toBeInTheDocument()
    const confirmation = { ...receipt.confirmation, showEditLink: true }
    flushSync(() => root.render(<SubmissionReceipt receipt={{ ...receipt, confirmation }} session={session} t={t} />))
    await expect.element(button).not.toBeInTheDocument()
    flushSync(() => root.render(<SubmissionReceipt receipt={{ ...receipt, confirmation, editToken }} session={session} t={t} />))
    await button.click()
    expect(submit).toHaveBeenCalledOnce()
    const form = host.querySelector('form')
    expect(form?.getAttribute('action')).toBe('/e/editor')
    expect(form?.method).toBe('post')
    expect(new FormData(form ?? expect.unreachable('Expected edit action form')).get('proof')).toBe(editToken)
  } finally { root.unmount(); host.remove() }
})

test('shows the results of the response below the confirmation message', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const results = [{ label: 'Your score', value: '22', title: 'High', text: 'Well done' }, { label: 'Second', value: '3' }]
  try {
    flushSync(() => root.render(<SubmissionReceipt receipt={{ ...receipt, confirmation: { ...receipt.confirmation, showPdfDownload: false, results } }} session={session} t={t} />))
    await expect.element(page.getByRole('heading', { name: 'Your score' })).toBeVisible()
    await expect.element(page.getByText('22 · High', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Well done', { exact: true })).toBeVisible()
    await expect.element(page.getByText('3', { exact: true })).toBeVisible()
  } finally { root.unmount(); host.remove() }
})
