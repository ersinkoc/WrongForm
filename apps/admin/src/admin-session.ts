import { csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import type { AccountProfile, WrongformClient } from '@wrongform/sdk'

const channelName = 'wrongform-admin-session'
const storageMarker = 'wrongform-admin-session-ended'
const ended = 'ended'

function sessionChannel() {
  try { return new BroadcastChannel(channelName) } catch { return undefined }
}

export const fetchAdmin: typeof fetch = async (input, init) => {
  const response = await globalThis.fetch(input, init)
  if (response.status !== 204 || typeof input !== 'string') return response
  const { origin, pathname } = new URL(input, window.location.origin)
  const revokesSession = (init?.method === 'POST' && pathname === '/api/v1/auth/logout') ||
    (init?.method === 'DELETE' && (pathname === '/api/v1/me/sessions' || pathname === '/api/v1/me/totp'))
  if (origin === window.location.origin && revokesSession) {
    const channel = sessionChannel()
    try { channel?.postMessage(ended) } catch { /* Local storage can still notify other tabs. */ }
    finally { channel?.close() }
    try {
      const storage = window.localStorage
      storage.setItem(storageMarker, ended)
      storage.removeItem(storageMarker)
    } catch { /* Browsers can disable storage for this context. */ }
  }
  return response
}

function sameGrantSet(previous: readonly string[], next: readonly string[]) {
  const before = new Set(previous)
  const after = new Set(next)
  return before.size === after.size && [...before].every(grant => after.has(grant))
}

function samePermissions(previous: AccountProfile['permissions'], next: AccountProfile['permissions']) {
  const workspaces = Object.entries(previous.workspaces)
  return sameGrantSet(previous.tenant, next.tenant) && workspaces.length === Object.keys(next.workspaces).length &&
    workspaces.every(([id, grants]) => {
      const current = next.workspaces[id]
      return current !== undefined && sameGrantSet(grants, current)
    })
}

export function watchAdminSession(documentBody: HTMLElement, profile: AccountProfile, readProfile: WrongformClient['profile'], refresh: () => void) {
  const channel = sessionChannel()
  const csrf = csrfFromCookie(document.cookie)
  let probe: AbortController | undefined
  let awaitingRestore = false
  let refreshing = false

  function cancelProbe() {
    const current = probe
    probe = undefined
    current?.abort()
  }

  function refreshDocument() {
    if (refreshing) return
    refreshing = true
    cancelProbe()
    documentBody.hidden = true
    awaitingRestore = true
    refresh()
  }

  function credentialChanged() {
    return csrfFromCookie(document.cookie) !== csrf
  }

  function check() {
    if (refreshing) return
    if (credentialChanged()) {
      refreshDocument()
      return
    }
    if (probe) return
    const current = new AbortController()
    probe = current
    const timeout = window.setTimeout(() => current.abort(), 5_000)
    void readProfile(current.signal).then(next => {
      if (probe !== current) return
      if (credentialChanged() || next.user.id !== profile.user.id || next.activeTenantId !== profile.activeTenantId ||
        next.user.isPlatformAdmin !== profile.user.isPlatformAdmin || !samePermissions(profile.permissions, next.permissions)) {
        refreshDocument()
      } else if (awaitingRestore) {
        awaitingRestore = false
        documentBody.hidden = false
      }
    }, error => {
      if (probe === current && (awaitingRestore || (error instanceof WrongformApiError && error.status === 401))) refreshDocument()
    }).finally(() => {
      window.clearTimeout(timeout)
      if (probe === current) probe = undefined
    })
  }

  function hide(event: PageTransitionEvent) {
    if (!event.persisted) return
    cancelProbe()
    awaitingRestore = true
    documentBody.hidden = true
  }

  function show(event: PageTransitionEvent) {
    if (event.persisted) check()
  }

  function visible() {
    if (document.visibilityState === 'visible') check()
  }

  function stored(event: StorageEvent) {
    if (event.key !== storageMarker || event.newValue !== ended) return
    try {
      if (event.storageArea !== window.localStorage) return
    } catch { return }
    refreshDocument()
  }

  channel?.addEventListener('message', event => { if (event.data === ended) refreshDocument() })
  window.addEventListener('storage', stored)
  document.addEventListener('visibilitychange', visible)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  return () => {
    cancelProbe()
    channel?.close()
    window.removeEventListener('storage', stored)
    document.removeEventListener('visibilitychange', visible)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
    if (awaitingRestore) documentBody.hidden = false
  }
}
