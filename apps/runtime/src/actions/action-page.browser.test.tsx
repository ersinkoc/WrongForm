import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ActionPage } from './action-page.js'

test('opening a preselected email approval never submits and a required comment gates the explicit decision', async () => {
  const token = 'A'.repeat(43)
  const proof = 'B'.repeat(43)
  const posts = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(url).toBe('/api/public/v1/actions/' + token)
    expect(init?.credentials).toBe('omit')
    if (init?.method !== 'POST') return Response.json({
      title: { tr: 'Talebi incele' }, formTitle: 'Satın alma', number: 12, csrf: proof, requireComment: 'onReject',
      expiresAt: '2026-12-09T01:00:00.000Z', summary: [{ label: { tr: 'Tutar' }, value: 125 }], decisions: ['approved', 'rejected'],
    })
    posts(JSON.parse(String(init.body)))
    return new Response(null, { status: 204 })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<ActionPage token={token} language="tr" preselected="rejected" />))
    await expect.element(page.getByRole('heading', { name: 'Talebi incele' })).toBeVisible()
    await expect.element(page.getByRole('region', { name: 'Yanıt özeti' }).getByText('125', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('combobox', { name: 'Karar' })).toHaveTextContent('Reddet')
    const submit = page.getByRole('button', { name: 'Kararı kaydet' })
    await expect.element(submit).toBeDisabled()
    expect(posts).not.toHaveBeenCalled()
    await page.getByRole('textbox', { name: 'Yorum' }).fill('Bütçeyi güncelleyin.')
    await submit.click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Karar kaydedildi.')
    expect(posts).toHaveBeenCalledExactlyOnceWith({ decision: 'rejected', comment: 'Bütçeyi güncelleyin.', csrf: proof })
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
