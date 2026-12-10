import { createHmac } from 'node:crypto'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import type { DatabasePool, DatabasePools, IssuedAdminSession, PlatformOperation } from '@wrongform/kernel'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from 'vitest'

export const passwordInstallation = { id: 'auth-password', package: '@wrongform/plugin-auth-password', version: '0.1.0', trust: 'core' } as const
export const totpInstallation = { id: 'auth-totp', package: '@wrongform/plugin-auth-totp', version: '0.1.0', trust: 'core' } as const
export const passkeyInstallation = { id: 'auth-passkey', package: '@wrongform/plugin-auth-passkey', version: '0.1.0', trust: 'core' } as const
export const magicInstallation = { id: 'auth-magic-link', package: '@wrongform/plugin-auth-magic-link', version: '0.1.1', trust: 'core' } as const
export const oidcInstallation = { id: 'auth-oidc', package: '@wrongform/plugin-auth-oidc', version: '0.1.0', trust: 'core' } as const
export const samlInstallation = { id: 'auth-saml', package: '@wrongform/plugin-auth-saml', version: '0.1.0', trust: 'core' } as const
export const scimInstallation = { id: 'auth-scim', package: '@wrongform/plugin-auth-scim', version: '0.1.0', trust: 'core' } as const
type Installation = typeof passwordInstallation | typeof totpInstallation | typeof passkeyInstallation | typeof magicInstallation | typeof oidcInstallation | typeof samlInstallation | typeof scimInstallation

export function authenticatorCode(secret: string, counter: number): string {
  const bits = Array.from(secret, char => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')).join('')
  const bytes = bits.match(/.{8}/gu)?.map(byte => Number.parseInt(byte, 2)) ?? []
  const input = Buffer.alloc(8)
  input.writeBigUInt64BE(BigInt(counter))
  const hash = createHmac('sha1', Buffer.from(bytes)).update(input).digest()
  return String((hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export async function freshAuthenticatorCounter(): Promise<number> {
  const remaining = 30_000 - (Date.now() % 30_000)
  if (remaining < 3_000) await delay(remaining + 50)
  return Math.floor(Date.now() / 30_000)
}

export function testAuthenticatorClock(database: DatabasePools) {
  let counter = Math.floor(Date.now() / 30_000)
  const timedDatabase: DatabasePools = {
    ...database,
    withPlatform(operation, run) {
      return database.withPlatform(operation, sql => {
        if (operation !== 'identity') return run(sql)
        return run({
          ...sql,
          query(statement, parameters) {
            if (statement === 'SELECT clock_timestamp() AS now') {
              return sql.query('SELECT $1::timestamptz AS now', [new Date(counter * 30_000).toISOString()])
            }
            return sql.query(statement, parameters)
          },
        })
      })
    },
  }
  return {
    database: timedDatabase,
    counter: () => counter,
    advanceStep() { counter += 1 },
  }
}

const approvals = {
  'auth-oidc': ['identity:oidc'], 'auth-saml': ['identity:saml'], 'auth-scim': ['identity:scim'],
  'auth-password': ['identity:passwords'], 'auth-passkey': ['identity:passkeys'], 'auth-totp': ['identity:totp'], 'auth-magic-link': ['identity:magic-links', 'jobs', 'notify:send'],
} as const

async function browserSessionCredentials(page: Page, origin: string) {
  const cookies = await page.context().cookies(origin)
  const token = cookies.find(cookie => cookie.name === '__Host-wf_session')?.value ?? expect.unreachable('Expected session cookie')
  const csrf = cookies.find(cookie => cookie.name === '__Host-wf_csrf')?.value ?? expect.unreachable('Expected CSRF cookie')
  return { token, csrf }
}

export async function enrollLocalTestTotp(origin: string, session: IssuedAdminSession, counter: number) {
  const headers = {
    Origin: origin, 'X-WF-CSRF': session.csrfToken, 'Content-Type': 'application/json',
    Cookie: `__Host-wf_session=${session.token}; __Host-wf_csrf=${session.csrfToken}`,
  }
  const setup = await fetch(origin + '/api/v1/me/totp', { method: 'POST', headers })
  expect(setup.status).toBe(200)
  const { secret } = v.object({ secret: v.string() }).parse(await setup.json())
  const confirmed = await fetch(origin + '/api/v1/auth/mfa/totp/confirm', {
    method: 'POST', headers, body: JSON.stringify({ code: authenticatorCode(secret, counter) }),
  })
  expect(confirmed.status).toBe(200)
  return secret
}

export async function verifyKeycloakSessionTotp(page: Page, origin: string, tenantSlug: string, code: string) {
  await page.waitForURL(url => url.origin === origin && url.pathname === '/admin/login' && url.searchParams.has('challengeId'))
  const url = new URL(page.url())
  expect(url.searchParams.get('tenant')).toBe(tenantSlug)
  const challengeId = v.string().parse(url.searchParams.get('challengeId'))
  const pending = await browserSessionCredentials(page, origin)
  for (const path of ['/api/v1/me', '/api/v1/me/sessions', '/admin/forms']) {
    expect((await page.request.get(origin + path)).status(), path).toBe(401)
  }
  const verified = await page.request.post(origin + '/api/v1/auth/mfa/verify', {
    headers: { Origin: origin, 'X-WF-CSRF': pending.csrf }, data: { challengeId, method: 'totp', response: code },
  })
  expect(verified.status()).toBe(200)
  expect(await verified.json()).toEqual({ mfaRequired: false })
  const renewed = await browserSessionCredentials(page, origin)
  expect(renewed.token === pending.token).toBe(false)
  expect(renewed.csrf === pending.csrf).toBe(false)
  const management = await page.request.get(origin + '/admin/forms')
  expect(management.status()).toBe(200)
  return v.object({ tenantId: v.string() }).parse(await management.json()).tenantId
}

export async function verifyKeycloakSessionReauthentication(page: Page, origin: string, method: 'oidc' | 'saml') {
  const initial = await browserSessionCredentials(page, origin)
  const headers = { Origin: origin, 'X-WF-CSRF': initial.csrf }
  const collection = origin + '/api/v1/me/sessions'
  const currentSession = async () => {
    const response = await page.request.get(collection)
    expect(response.status()).toBe(200)
    const { items } = v.object({ items: v.array(v.object({ id: v.string(), current: v.boolean() }).passthrough()) }).parse(await response.json())
    return items.find(item => item.current)?.id ?? expect.unreachable('Expected one current session')
  }
  const id = await currentSession()
  const denied = await page.request.delete(collection, { headers })
  expect(denied.status()).toBe(403)
  expect(await denied.json()).toMatchObject({ code: 'auth.session_reauthentication_required' })
  const endpoint = origin + '/api/v1/auth/' + method + '/reauthenticate'
  expect((await page.request.post(endpoint, { headers: { Origin: origin } })).status()).toBe(403)
  const start = await page.request.post(endpoint, { headers })
  expect(start.status()).toBe(200)
  const { authorizationUrl } = v.object({ authorizationUrl: v.string() }).parse(await start.json())
  await page.goto(authorizationUrl)
  expect(new URL(page.url()).origin).toBe(new URL(authorizationUrl).origin)
  const username = page.locator('#username')
  if (await username.count() && await username.isEditable()) await username.fill('oidc-fixture')
  await page.locator('#password').fill('synthetic-keycloak-fixture-password', { timeout: 8_000 })
  const callback = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.origin === origin && url.pathname.startsWith('/api/v1/auth/' + method + '/') &&
      url.pathname.endsWith(method === 'oidc' ? '/callback' : '/acs')
  }, { timeout: 8_000 })
  await page.locator('#kc-login').click()
  const returned = await callback
  expect(returned.status(), returned.status() === 303 ? '' : await returned.text()).toBe(303)
  expect(returned.headers().location).toBe('/admin/account/security')
  await page.waitForURL(url => url.pathname === '/admin/account/security', { timeout: 8_000 })
  expect(new URL(page.url()).search).toBe('')
  expect(await currentSession()).toBe(id)
  const renewed = await browserSessionCredentials(page, origin)
  expect(renewed.token === initial.token).toBe(false)
  expect(renewed.csrf === initial.csrf).toBe(false)
  const closed = await page.request.delete(collection, { headers: { Origin: origin, 'X-WF-CSRF': renewed.csrf } })
  expect(closed.status()).toBe(204)
  expect((await page.request.get(origin + '/api/v1/me')).status()).toBe(401)
}

export function identityDatabase(pool: DatabasePool, additionalOperations: readonly PlatformOperation[] = []): DatabasePools {
  return {
    withTenant(tenantId, run, options) {
      return pool.transaction(async sql => {
        if (options?.snapshot) await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
        await sql.query('SET LOCAL ROLE wrongform_app')
        await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
        return run(sql)
      })
    },
    withPlatform(operation, run) {
      expect(['identity', 'rateLimit', ...additionalOperations]).toContain(operation)
      return pool.transaction(async sql => {
        await sql.query('SET LOCAL ROLE wrongform_platform')
        return run(sql)
      })
    },
    async close() {},
  }
}

export async function installAuthPlugins(directory: string, plugins: readonly Installation[]) {
  await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
  await Promise.all(plugins.map(plugin => symlink(fileURLToPath(new URL(`../../../plugins/${plugin.id}/`, import.meta.url)),
    join(directory, 'node_modules', plugin.package), 'junction')))
  const lock = Object.fromEntries(plugins.map(({ id, ...plugin }) => [id, {
    ...plugin, permissions: approvals[id],
  }]))
  await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: lock }))
}

export function readIdentityCookies(response: Response) {
  const cookies = response.headers.getSetCookie().filter(cookie => cookie.startsWith('__Host-wf_session=') || cookie.startsWith('__Host-wf_csrf='))
  expect(cookies).toHaveLength(2)
  expect(cookies[0]).toMatch(/^__Host-wf_session=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/)
  expect(cookies[1]).toMatch(/^__Host-wf_csrf=[A-Za-z0-9_-]+; Path=\/; Secure; SameSite=Lax$/)
  const values = cookies.map(cookie => cookie.split(';', 1)[0])
  return { cookie: values.join('; '), csrf: values[1]?.slice('__Host-wf_csrf='.length) ?? '' }
}

export function browserSessionCookies(origin: string, header: string): Parameters<BrowserContext['addCookies']>[0] {
  const domain = new URL(origin).hostname
  return header.split('; ').map(pair => {
    const separator = pair.indexOf('=')
    if (separator <= 0) throw new Error('Expected a session cookie name and value')
    const name = pair.slice(0, separator)
    return { name, value: pair.slice(separator + 1), domain, path: '/', secure: true,
      sameSite: 'Lax', httpOnly: name === '__Host-wf_session' }
  })
}
