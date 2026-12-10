import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ActionPage } from './action-page.js'

test('opening a preselected email approval never submits and a required comment gates the explicit decision', async () => {
  const token = 'A'.repeat(43) + '.' + 'C'.repeat(43)
  const proof = 'B'.repeat(43)
  const posts = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(url).toBe('/api/public/v1/workflow-action')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + token)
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

test('a legacy approval offers explicit recovery without loading the response summary', async () => {
  const locator = 'A'.repeat(43)
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(url).toBe('/api/public/v1/workflow-action/refresh')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + locator)
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('omit')
    expect(init?.body).toBe('{}')
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<ActionPage token={locator} language="en" preselected="approved" />))
    const recovery = page.getByRole('button', { name: 'Email a new link' })
    await expect.element(recovery).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
    await recovery.click()
    await expect.element(page.getByRole('status')).toHaveTextContent('If this request is still open, a new link will be sent to the original recipient.')
    expect(fetch).toHaveBeenCalledOnce()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
