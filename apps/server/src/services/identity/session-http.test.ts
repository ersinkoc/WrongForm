import { RequestContextStore } from '@wrongform/kernel'
import type { AdminSession, PermissionSet } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from '../../http/app.js'
import { createSessionAuthenticator, issuedSessionCookies, sessionCookies } from './session-http.js'

const authenticated: AdminSession = {
  id: 'ses_fixture', userId: 'usr_fixture', locale: 'tr', tenantId: 'tnt_fixture',
  mfaPending: false, mfaVerifiedAt: null, mfaMethod: null, isPlatformAdmin: false, primaryMethod: null,
  csrfToken: 'bound-csrf', expiresAt: new Date('2026-12-01T12:00:00Z'),
}

test('uses hashed-store verification and tenant permissions before granting HTTP identity and checking CSRF', async () => {
  const verify = vi.fn<(token: string) => Promise<AdminSession | null>>(async () => authenticated)
  const resolvePermissions = vi.fn<() => Promise<PermissionSet | null>>(async () => ({ tenant: new Set(['forms:edit']), workspaces: new Map() }))
  const requests = new RequestContextStore()
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    security: { requests, authenticate: createSessionAuthenticator({ sessions: { verify }, resolvePermissions }) },
    routes: [{
      method: 'post', path: '/api/v1/fixture', operationId: 'testSessionScope', summary: 'Session fixture', authentication: 'required',
      responses: { 200: { description: 'ok' } },
      handler() {
        const { actor, tenantId, locale, permissions } = requests.require()
        return Response.json({ actor, tenantId, locale, edit: permissions.tenant.has('forms:edit') })
      },
    }],
  })
  const invoke = (cookie: string, csrf = 'bound-csrf') => app.fetch(new Request('https://wrongform.test/api/v1/fixture', {
    method: 'POST', headers: { cookie, 'x-wf-csrf': csrf },
  }))
  const cookie = 'wf_session=credential; wf_csrf=bound-csrf'
  expect((await invoke('wf_session=first; wf_session=second; wf_csrf=bound-csrf')).status).toBe(401)
  expect(verify).not.toHaveBeenCalled()
  expect((await invoke(cookie, 'another-session')).status).toBe(403)
  const allowed = await invoke(cookie)
  expect(allowed.status).toBe(200)
  expect(await allowed.json()).toEqual({ actor: { kind: 'user', id: authenticated.userId }, tenantId: authenticated.tenantId, locale: 'tr', edit: true })
  expect(verify).toHaveBeenCalledWith('credential')
  expect(resolvePermissions).toHaveBeenCalledWith(authenticated.userId, authenticated.tenantId)
  verify.mockResolvedValueOnce({ ...authenticated, mfaPending: true })
  expect((await invoke(cookie)).status).toBe(401)
  verify.mockResolvedValueOnce(null)
  expect((await invoke(cookie)).status).toBe(401)
  resolvePermissions.mockResolvedValueOnce(null)
  expect((await invoke(cookie)).status).toBe(401)
  verify.mockResolvedValueOnce({ ...authenticated, tenantId: null })
  expect(await (await invoke(cookie)).json()).toMatchObject({ tenantId: null, edit: false })
  const prefixed = '__Host-wf_session=credential; __Host-wf_csrf=bound-csrf'
  expect((await invoke(prefixed + '; ' + cookie)).status).toBe(200)
  expect((await invoke('__Host-wf_session=credential; ' + cookie)).status).toBe(403)
  expect((await invoke(prefixed + '; __Host-wf_csrf=bound-csrf; ' + cookie)).status).toBe(403)
  expect((await invoke(prefixed + '; __Host-wf_session=credential; ' + cookie)).status).toBe(401)
  expect((await invoke('__Host-wf_session=; ' + cookie)).status).toBe(401)
  verify.mockResolvedValueOnce(null)
  expect((await invoke(prefixed + '; ' + cookie)).status).toBe(401)
})

test('sets secure, host-only cookies and exposes only the CSRF cookie to client scripts', () => {
  const credentials = { token: 'credential', csrfToken: 'bound-csrf' }
  const pair = sessionCookies(credentials)
  expect(pair).toEqual([
    '__Host-wf_session=credential; Path=/; Secure; HttpOnly; SameSite=Lax',
    '__Host-wf_csrf=bound-csrf; Path=/; Secure; SameSite=Lax',
  ])
  expect(issuedSessionCookies(credentials)).toEqual([
    ...pair, 'wf_session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    'wf_csrf=; Path=/; Secure; SameSite=Lax; Max-Age=0',
  ])
})
