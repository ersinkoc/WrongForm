import { createHmac } from 'node:crypto'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { DatabasePool, DatabasePools, PlatformOperation } from '@wrongform/kernel'
import { expect } from 'vitest'

export const passwordInstallation = { id: 'auth-password', package: '@wrongform/plugin-auth-password', version: '0.1.0', trust: 'core' } as const
export const totpInstallation = { id: 'auth-totp', package: '@wrongform/plugin-auth-totp', version: '0.1.0', trust: 'core' } as const
export const magicInstallation = { id: 'auth-magic-link', package: '@wrongform/plugin-auth-magic-link', version: '0.1.1', trust: 'core' } as const
export const oidcInstallation = { id: 'auth-oidc', package: '@wrongform/plugin-auth-oidc', version: '0.1.0', trust: 'core' } as const
export const samlInstallation = { id: 'auth-saml', package: '@wrongform/plugin-auth-saml', version: '0.1.0', trust: 'core' } as const
export const scimInstallation = { id: 'auth-scim', package: '@wrongform/plugin-auth-scim', version: '0.1.0', trust: 'core' } as const
type Installation = typeof passwordInstallation | typeof totpInstallation | typeof magicInstallation | typeof oidcInstallation | typeof samlInstallation | typeof scimInstallation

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
  'auth-password': ['identity:passwords'], 'auth-totp': ['identity:totp'], 'auth-magic-link': ['identity:magic-links', 'jobs', 'notify:send'],
} as const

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
  const cookies = response.headers.getSetCookie().filter(cookie => cookie.startsWith('wf_session=') || cookie.startsWith('wf_csrf='))
  expect(cookies).toHaveLength(2)
  expect(cookies[0]).toMatch(/^wf_session=[A-Za-z0-9_-]+; Path=\/; Secure; HttpOnly; SameSite=Lax$/)
  expect(cookies[1]).toMatch(/^wf_csrf=[A-Za-z0-9_-]+; Path=\/; Secure; SameSite=Lax$/)
  const values = cookies.map(cookie => cookie.split(';', 1)[0])
  return { cookie: values.join('; '), csrf: values[1]?.slice('wf_csrf='.length) ?? '' }
}
