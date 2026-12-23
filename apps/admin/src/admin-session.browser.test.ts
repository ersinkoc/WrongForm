import type { AccountProfile, WrongformClient } from '@wrongform/sdk'
import { previewScenarioScope } from '@wrongform/builder-react'
import { WrongformApiError } from '@wrongform/sdk'
import { expect, test, vi } from 'vitest'
import { fetchAdmin, watchAdminSession } from './admin-session.js'

const profile: AccountProfile = {
  user: { id: 'editor', name: 'Editor', email: 'editor@example.test', locale: 'en', isPlatformAdmin: false },
  activeTenantId: null, memberships: [], permissions: { tenant: [], workspaces: {} },
}
const workspaceProfile: AccountProfile = {
  ...profile,
  activeTenantId: 'tnt_11111111111111111111111111',
  permissions: {
    tenant: ['forms:read', 'tenant:read'],
    workspaces: { first: ['forms:edit', 'submissions:read'], second: ['forms:read'] },
  },
}

test('hides a cached document and its portalled dialog until the management session is verified', async () => {
  const dialog = document.createElement('div')
  dialog.textContent = 'Account details'
  document.body.append(dialog)
  let resolveProbe!: (value: AccountProfile) => void
  const probe = new Promise<AccountProfile>(resolve => { resolveProbe = resolve })
  const verify = vi.fn(() => probe)
  const refresh = vi.fn()
  const close = watchAdminSession(document.body, profile, verify, refresh)
  try {
    expect(dialog.getClientRects().length).toBeGreaterThan(0)
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    expect(dialog.getClientRects()).toHaveLength(0)
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(dialog.getClientRects()).toHaveLength(0)
    resolveProbe(profile)
    await expect.poll(() => dialog.getClientRects().length).toBeGreaterThan(0)
    expect(verify).toHaveBeenCalledOnce()
    expect(refresh).not.toHaveBeenCalled()
  } finally { close(); dialog.remove() }
})

test.each([
  ['__Host-wf_csrf=' + 'a'.repeat(43), '__Host-wf_csrf=' + 'b'.repeat(43)],
  ['__Host-wf_csrf=' + 'a'.repeat(43), ''],
  ['', '__Host-wf_csrf=' + 'b'.repeat(43)],
])('keeps restored management hidden when its session cookie changes during the profile request', async (before, after) => {
  const cookie = vi.spyOn(document, 'cookie', 'get').mockReturnValue(before)
  const host = document.createElement('main')
  let resolveProbe!: (value: AccountProfile) => void
  const pending = new Promise<AccountProfile>(resolve => { resolveProbe = resolve })
  const verify = vi.fn<WrongformClient['profile']>(() => pending)
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const close = watchAdminSession(host, profile, verify, refresh)
  try {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    expect(verify).toHaveBeenCalledOnce()
    expect(host.hidden).toBe(true)

    cookie.mockReturnValue(after)
    resolveProbe(profile)
    await pending
    expect(host.hidden).toBe(true)
    expect(refresh).toHaveBeenCalledOnce()
  } finally { close(); cookie.mockRestore(); resolveProbe(profile) }
})

test.each([
  async () => { throw new WrongformApiError(401, 'auth.unauthenticated') },
  async () => { throw new TypeError('Network unavailable') },
  async () => ({ ...profile, activeTenantId: 'tnt_11111111111111111111111111' }),
])('refreshes an unverified or changed history session with the old document hidden', async verify => {
  const host = document.createElement('main')
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const close = watchAdminSession(host, profile, verify, refresh)
  try {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await expect.poll(() => refresh.mock.calls.length).toBe(1)
    expect(host.hidden).toBe(true)
  } finally { close() }
})

test.each([
  { tenant: ['forms:read'], workspaces: workspaceProfile.permissions.workspaces },
  { tenant: workspaceProfile.permissions.tenant, workspaces: { first: ['submissions:read'], second: ['forms:read'] } },
  { tenant: workspaceProfile.permissions.tenant, workspaces: { first: ['forms:edit', 'submissions:read'], third: ['forms:read'] } },
])('reopens the management shell when permission sets change within the same tenant', async permissions => {
  const host = document.createElement('main')
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const verify = vi.fn(async () => ({ ...workspaceProfile, permissions }))
  const close = watchAdminSession(host, workspaceProfile, verify, refresh)
  try {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await expect.poll(() => refresh.mock.calls.length).toBe(1)
    expect(host.hidden).toBe(true)
  } finally { close() }
})

test('restores the document when the same permissions are returned in a different order', async () => {
  const host = document.createElement('main')
  const refresh = vi.fn()
  const verify = vi.fn(async () => ({
    ...workspaceProfile,
    permissions: { tenant: ['tenant:read', 'forms:read'], workspaces: { second: ['forms:read'], first: ['submissions:read', 'forms:edit'] } },
  }))
  const close = watchAdminSession(host, workspaceProfile, verify, refresh)
  try {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    await expect.poll(() => host.hidden).toBe(false)
    expect(verify).toHaveBeenCalledOnce()
    expect(refresh).not.toHaveBeenCalled()
  } finally { close() }
})

test('refreshes a revoked session when the tab becomes visible', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const host = document.createElement('main')
  const refresh = vi.fn()
  const verify = vi.fn().mockRejectedValueOnce(new TypeError('Network unavailable'))
    .mockRejectedValueOnce(new WrongformApiError(401, 'auth.unauthenticated'))
  const close = watchAdminSession(host, profile, verify, refresh)
  try {
    document.dispatchEvent(new Event('visibilitychange'))
    await expect.poll(() => verify.mock.calls.length).toBe(1)
    expect(host.hidden).toBe(false)
    expect(refresh).not.toHaveBeenCalled()
    document.dispatchEvent(new Event('visibilitychange'))
    await expect.poll(() => refresh.mock.calls.length).toBe(1)
    expect(host.hidden).toBe(true)
  } finally { close(); visibility.mockRestore() }
})

test('hides a visible management view when a rejected API request leads to a confirmed revocation', async () => {
  const host = document.createElement('main')
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const verify = vi.fn().mockRejectedValue(new WrongformApiError(401, 'auth.unauthenticated'))
  const close = watchAdminSession(host, profile, verify, refresh)
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }))
  try {
    expect((await fetchAdmin('/api/v1/forms')).status).toBe(401)
    await expect.poll(() => refresh.mock.calls.length).toBe(1)
    expect(host.hidden).toBe(true)
    expect(verify).toHaveBeenCalledOnce()
  } finally { close(); fetch.mockRestore() }
})

test('rechecks after authorization changes without trusting an older profile or restarting for each denial', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const host = document.createElement('main')
  let resolveOlder!: (value: AccountProfile) => void
  let resolveCurrent!: (value: AccountProfile) => void
  const older = new Promise<AccountProfile>(resolve => { resolveOlder = resolve })
  const current = new Promise<AccountProfile>(resolve => { resolveCurrent = resolve })
  const verify = vi.fn<WrongformClient['profile']>().mockReturnValueOnce(older).mockReturnValueOnce(current)
  const refresh = vi.fn()
  const close = watchAdminSession(host, profile, verify, refresh)
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }))
  try {
    document.dispatchEvent(new Event('visibilitychange'))
    await fetchAdmin('https://another.example.test/api/v1/forms')
    await fetchAdmin('/api/v1/auth/login', { method: 'POST' })
    expect(verify).toHaveBeenCalledOnce()
    await Promise.all([fetchAdmin('/api/platform/v1/tenants'), fetchAdmin('/api/v1/forms')])
    expect(verify).toHaveBeenCalledTimes(2)
    expect(verify.mock.calls[0]?.[0]?.aborted).toBe(true)
    expect(verify.mock.calls[1]?.[0]?.aborted).toBe(false)
    resolveOlder({ ...profile, activeTenantId: workspaceProfile.activeTenantId })
    resolveCurrent(profile)
    await current
    expect(refresh).not.toHaveBeenCalled()
    expect(host.hidden).toBe(false)
  } finally { close(); fetch.mockRestore(); visibility.mockRestore(); resolveOlder(profile); resolveCurrent(profile) }
})

test('sends a same-origin notification only after confirmed session termination', async () => {
  const messages = vi.fn()
  vi.stubGlobal('BroadcastChannel', class {
    postMessage = messages
    close() {}
  })
  try {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    expect(messages).not.toHaveBeenCalled()
    fetch.mockResolvedValue(new Response(null, { status: 204 }))
    await fetchAdmin('/api/v1/me/sessions/session-id', { method: 'DELETE' })
    await fetchAdmin('https://another.example.test/api/v1/auth/logout', { method: 'POST' })
    expect(messages).not.toHaveBeenCalled()
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    await fetchAdmin('/api/v1/me/sessions', { method: 'DELETE' })
    await fetchAdmin('/api/v1/me/totp', { method: 'DELETE' })
    expect(messages.mock.calls).toEqual([['ended'], ['ended'], ['ended']])
  } finally { vi.unstubAllGlobals() }
})

test('removes saved preview scenarios from this browser only after a confirmed sign-out', async () => {
  const scenarios = [previewScenarioScope('tenant', 'editor', 'form') + 'First', previewScenarioScope('tenant', 'colleague', 'form') + 'Second']
  const other = 'wrongform-scenario-neighbour'
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  try {
    for (const key of [...scenarios, other]) localStorage.setItem(key, 'fixture')
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    await fetchAdmin('/api/v1/me/sessions/session-id', { method: 'DELETE' })
    expect(scenarios.map(key => localStorage.getItem(key))).toEqual(['fixture', 'fixture'])
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    expect(scenarios.map(key => localStorage.getItem(key))).toEqual([null, null])
    expect(localStorage.getItem(other)).toBe('fixture')
  } finally {
    for (const key of [...scenarios, other]) localStorage.removeItem(key)
    vi.unstubAllGlobals()
  }
})

test('notifies another document through storage when the session channel is unavailable', async () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const received = vi.fn<(event: StorageEvent) => void>()
  frame.contentWindow?.addEventListener('storage', received)
  vi.stubGlobal('BroadcastChannel', class { constructor() { throw new Error('Channel unavailable') } })
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  try {
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    await fetchAdmin('https://another.example.test/api/v1/auth/logout', { method: 'POST' })
    expect(storage).not.toHaveBeenCalled()
    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    expect(storage).toHaveBeenCalledExactlyOnceWith('wrongform-admin-session-ended', 'ended')
    await expect.poll(() => received.mock.calls.map(([event]) => [event.key, event.newValue])).toEqual(expect.arrayContaining([
      ['wrongform-admin-session-ended', 'ended'], ['wrongform-admin-session-ended', null],
    ]))
    expect(localStorage.getItem('wrongform-admin-session-ended')).toBeNull()
  } finally { storage.mockRestore(); frame.remove(); vi.unstubAllGlobals() }
})

test('conceals management on the expected storage marker and ignores duplicate termination events', async () => {
  const host = document.createElement('main')
  const profileCheck = vi.fn(async () => profile)
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const sender = new BroadcastChannel('wrongform-admin-session')
  const close = watchAdminSession(host, profile, profileCheck, refresh)
  const observer = new BroadcastChannel('wrongform-admin-session')
  const key = 'wrongform-admin-session-ended'
  try {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'ended', storageArea: sessionStorage }))
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'ended', storageArea: localStorage }))
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: null, storageArea: localStorage }))
    expect(host.hidden).toBe(false)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'ended', storageArea: localStorage }))
    expect(host.hidden).toBe(true)
    expect(refresh).toHaveBeenCalledOnce()
    const delivered = new Promise(resolve => observer.addEventListener('message', resolve, { once: true }))
    sender.postMessage('ended')
    await delivered
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'ended', storageArea: localStorage }))
    expect(refresh).toHaveBeenCalledOnce()
    expect(profileCheck).not.toHaveBeenCalled()
  } finally { close(); sender.close(); observer.close() }
})

test('conceals the previous management view on confirmed logout while a profile check is pending', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  const host = document.createElement('main')
  let resolveProbe!: (value: AccountProfile) => void
  const pending = new Promise<AccountProfile>(resolve => { resolveProbe = resolve })
  const verify = vi.fn<WrongformClient['profile']>(() => pending)
  const refresh = vi.fn(() => { expect(host.hidden).toBe(true) })
  const close = watchAdminSession(host, profile, verify, refresh)
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
  try {
    document.dispatchEvent(new Event('visibilitychange'))
    expect(verify).toHaveBeenCalledOnce()

    await fetchAdmin('/api/v1/auth/logout', { method: 'POST' })
    await expect.poll(() => refresh.mock.calls.length).toBe(1)
    expect(verify.mock.calls[0]?.[0]?.aborted).toBe(true)
    expect(verify).toHaveBeenCalledOnce()

    resolveProbe(profile)
    await pending
    expect(host.hidden).toBe(true)
  } finally { close(); fetch.mockRestore(); visibility.mockRestore(); resolveProbe(profile) }
})
