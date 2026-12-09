import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ResponseEncryptionSettings } from './response-encryption-settings.js'

test('reports the active response key status only after a check and clears old results while waiting', async () => {
  await page.viewport(390, 844)
  let resolveResponse: (response: Response) => void = () => expect.unreachable('Expected the key check promise')
  const pending = new Promise<Response>(resolve => { resolveResponse = resolve })
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ status: 'uninitialized' }))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json({ status: 'unavailable' }))
  vi.stubGlobal('fetch', request)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ResponseEncryptionSettings /></ApiProvider></I18nProvider>))
  try {
    const region = page.getByRole('region', { name: 'Response encryption' })
    const check = region.getByRole('button', { name: 'Check key access' })
    expect(request).not.toHaveBeenCalled()
    check.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(region.getByText('No response key has been created yet.')).toBeVisible()
    expect(request.mock.lastCall?.[0]).toBe('/api/v1/tenant/response-encryption/check')
    expect(request.mock.lastCall?.[1]?.method).toBe('POST')
    await check.click()
    await expect.element(check).toBeDisabled()
    await expect.element(region.getByText('No response key has been created yet.')).not.toBeInTheDocument()
    resolveResponse(Response.json({ status: 'ready', version: 3 }))
    await expect.element(region.getByText('Key version 3 is available.')).toBeVisible()
    await check.click()
    await expect.element(region.getByText('The active response key could not be opened.')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('prepares the local response key after the organization manager checks its status', async () => {
  const request = vi.fn<typeof fetch>(async (url, init) => {
    expect(init?.method).toBe('POST')
    if (url === '/api/v1/tenant/response-encryption/check') return Response.json({ status: 'uninitialized' })
    expect(url).toBe('/api/v1/tenant/response-encryption/initialize')
    return Response.json({ status: 'ready', version: 1 })
  })
  vi.stubGlobal('fetch', request)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ResponseEncryptionSettings /></ApiProvider></I18nProvider>))
  try {
    const region = page.getByRole('region', { name: 'Response encryption' })
    const prepare = region.getByRole('button', { name: 'Prepare response key' })
    await expect.element(prepare).not.toBeInTheDocument()
    await region.getByRole('button', { name: 'Check key access' }).click()
    await expect.element(region.getByRole('status')).toHaveTextContent('No response key has been created yet.')
    await prepare.click()
    await expect.element(region.getByRole('status')).toHaveTextContent('Key version 1 is available.')
    await expect.element(prepare).not.toBeInTheDocument()
    expect(request).toHaveBeenCalledTimes(2)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
