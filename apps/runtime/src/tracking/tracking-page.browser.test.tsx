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
