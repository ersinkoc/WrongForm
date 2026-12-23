import { csrfFromCookie, WrongformApiError } from '@wrongform/sdk'
import type { AccountProfile, WrongformClient } from '@wrongform/sdk'

const channelName = 'wrongform-admin-session'
const storageMarker = 'wrongform-admin-session-ended'
const ended = 'ended'
const sessionRejected = 'wrongform-admin-session-rejected'
// The form editor stores named preview scenarios under this prefix. Importing its scope helper would load the editor at sign-in.
const previewScenarioPrefix = 'wrongform.preview/'

function sessionChannel() {
  try { return new BroadcastChannel(channelName) } catch { return undefined }
}

function clearPreviewScenarios() {
  try {
    const storage = window.localStorage
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    for (const key of keys) if (key?.startsWith(previewScenarioPrefix)) storage.removeItem(key)
  } catch { /* Browsers can disable storage for this context. */ }
}

export const fetchAdmin: typeof fetch = async (input, init) => {
  const response = await globalThis.fetch(input, init)
  if ((response.status !== 204 && response.status !== 401) || typeof input !== 'string') return response
  const { origin, pathname } = new URL(input, window.location.origin)
  if (origin !== window.location.origin) return response
  if (response.status === 401) {
    const managedRequest = pathname.startsWith('/api/platform/v1/') ||
      (pathname.startsWith('/api/v1/') && !pathname.startsWith('/api/v1/auth/') && pathname !== '/api/v1/setup')
    if (managedRequest && pathname !== '/api/v1/me') window.dispatchEvent(new Event(sessionRejected))
    return response
  }
  const revokesSession = (init?.method === 'POST' && pathname === '/api/v1/auth/logout') ||
    (init?.method === 'DELETE' && (pathname === '/api/v1/me/sessions' || pathname === '/api/v1/me/totp'))
  if (revokesSession) {
    clearPreviewScenarios()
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
  let probe: { controller: AbortController; afterRejection: boolean } | undefined
  let awaitingRestore = false
  let refreshing = false

  function cancelProbe() {
    const current = probe
    probe = undefined
    current?.controller.abort()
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

  function check(afterRejection = false) {
    if (refreshing) return
    if (credentialChanged()) {
      refreshDocument()
      return
    }
    if (probe) {
      if (!afterRejection || probe.afterRejection) return
      cancelProbe()
    }
    const controller = new AbortController()
    const current = { controller, afterRejection }
    probe = current
    const timeout = window.setTimeout(() => controller.abort(), 5_000)
    void readProfile(controller.signal).then(next => {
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

  function rejected() {
    check(true)
  }

  function stored(event: StorageEvent) {
    if (event.key !== storageMarker || event.newValue !== ended) return
    try {
      if (event.storageArea !== window.localStorage) return
    } catch { return }
    refreshDocument()
  }

  channel?.addEventListener('message', event => { if (event.data === ended) refreshDocument() })
  window.addEventListener(sessionRejected, rejected)
  window.addEventListener('storage', stored)
  document.addEventListener('visibilitychange', visible)
  window.addEventListener('pagehide', hide)
  window.addEventListener('pageshow', show)
  return () => {
    cancelProbe()
    channel?.close()
    window.removeEventListener(sessionRejected, rejected)
    window.removeEventListener('storage', stored)
    document.removeEventListener('visibilitychange', visible)
    window.removeEventListener('pagehide', hide)
    window.removeEventListener('pageshow', show)
    if (awaitingRestore) documentBody.hidden = false
  }
}
