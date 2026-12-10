import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TrackingPage } from './tracking-page.js'

test('points to the private correction email while the public review is open', async () => {
  const token = 'A'.repeat(43)
  const receipt = { number: 12, submittedAt: '2026-12-08T01:00:00.000Z', status: { tr: 'İncelemede' } }
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ ...receipt, correctionPending: true }))
    .mockResolvedValueOnce(Response.json(receipt)))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<TrackingPage token={token} language="tr" />))
    const notice = page.getByRole('region', { name: 'Düzeltme istendi' })
    await expect.element(notice).toBeVisible()
    await expect.element(notice.getByText('Doğrulanmış e-posta adresinize gönderilen düzeltme bağlantısını açın.', { exact: true })).toBeVisible()
    expect(host.querySelector('a[href*="/e/"]')).toBeNull()
    await page.getByRole('button', { name: 'Durumu yenile' }).click()
    await expect.element(page.getByText('İncelemede', { exact: true })).toBeVisible()
    await expect.element(notice).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('an expired tracking link requests a replacement only after an explicit click', async () => {
  const locator = 'A'.repeat(43)
  const token = locator + '.1760000000000.' + 'B'.repeat(43)
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({}, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<TrackingPage token={token} language="en" />))
    const recovery = page.getByRole('button', { name: 'Email a new link' })
    await expect.element(recovery).toBeVisible()
    expect(fetch).toHaveBeenCalledOnce()
    await recovery.click()
    await expect.element(page.getByRole('status')).toHaveTextContent(
      'If tracking is still available, a new link will be sent to the verified email address.')
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/public/v1/response-status',
      expect.objectContaining({ method: 'GET', credentials: 'omit' }))
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer ' + token)
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/public/v1/response-status/refresh',
      expect.objectContaining({ method: 'POST', credentials: 'omit', body: '{}' }))
    expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('authorization')).toBe('Bearer ' + locator)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
