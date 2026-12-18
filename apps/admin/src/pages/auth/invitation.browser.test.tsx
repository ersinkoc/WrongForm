import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { useRoute } from '../../router.js'
import Invitation from './invitation.js'

const first = 'A'.repeat(43) + '.tnt_' + '0'.repeat(26) + '.mem_' + '1'.repeat(26)
const second = 'B'.repeat(43) + '.tnt_' + '1'.repeat(26) + '.mem_' + '0'.repeat(26)
const acceptRoute = '/admin/invitations/accept'
const requestPath = '/api/v1/invitations/accept'

function RoutedInvitation() {
  const url = useRoute()
  return <Invitation token={url.hash.slice(1)} signedIn={false} />
}

function mountInvitation(token: string) {
  const original = window.location.href
  const originalState = window.history.state
  window.history.replaceState(null, '', acceptRoute + '#' + token)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <RoutedInvitation />
  </ApiProvider></I18nProvider>))
  return () => {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    window.history.replaceState(originalState, '', original)
  }
}

test('opens a new confirmation after a different invitation is accepted', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  const dispose = mountInvitation(first)
  try {
    const accept = page.getByRole('button', { name: 'Accept invitation' })
    const accepted = page.getByRole('heading', { name: 'Invitation accepted' })
    await accept.click()
    await expect.element(accepted).toBeVisible()
    expect(window.location.hash).toBe('')

    window.location.hash = second
    await expect.element(accept).toBeEnabled()
    await expect.element(accepted).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(1)
    await accept.click()
    await expect.element(accepted).toBeVisible()
    expect(window.location.hash).toBe('')
    expect(fetch.mock.calls.map(([url, init]) => [url, init?.method, init?.credentials, new Headers(init?.headers).get('authorization')])).toEqual([
      [requestPath, 'POST', 'omit', 'Bearer ' + first], [requestPath, 'POST', 'omit', 'Bearer ' + second],
    ])
  } finally { dispose() }
})

test('retains the current invitation when the earlier acceptance response arrives late', async () => {
  let release!: () => void
  const pending = new Promise<Response>(resolve => { release = () => resolve(new Response(null, { status: 204 })) })
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 })).mockReturnValueOnce(pending)
  vi.stubGlobal('fetch', fetch)
  const dispose = mountInvitation(first)
  try {
    const accept = page.getByRole('button', { name: 'Accept invitation' })
    await accept.click()
    await expect.element(accept).toBeDisabled()
    window.location.hash = second
    await expect.element(accept).toBeEnabled()
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    release()
    await pending
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(window.location.hash).toBe('#' + second)
    await expect.element(accept).toBeEnabled()
    expect(fetch).toHaveBeenCalledTimes(1)
    await accept.click()
    await expect.element(page.getByRole('heading', { name: 'Invitation accepted' })).toBeVisible()
    expect(fetch).toHaveBeenLastCalledWith(requestPath, expect.objectContaining({ method: 'POST' }))
  } finally { release(); dispose() }
})
