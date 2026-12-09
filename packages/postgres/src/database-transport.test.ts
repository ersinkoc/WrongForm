import { afterEach, expect, test, vi } from 'vitest'
import { databaseTransportUrl } from './database-transport.js'

const direct = 'postgresql://fixture@database.example.test/wrongform'

afterEach(() => vi.unstubAllEnvs())

test('requires a single authenticated TLS mode and explicit CA when enabled', () => {
  vi.stubEnv('WRONGFORM_DATABASE_TLS_REQUIRED', 'true')
  const verified = direct + '?sslmode=verify-full&sslrootcert=%2Frun%2Fcerts%2Froot.crt'
  expect(databaseTransportUrl(verified)).toBe(verified)
  for (const url of [direct, verified + '&sslmode=disable', verified + '&ssl=false', verified + '&host=/tmp',
    verified + '&hostaddr=198.51.100.10', verified.replace('verify-full', 'require'),
    direct + '?sslmode=verify-full&sslrootcert=root.crt']) {
    expect(() => databaseTransportUrl(url)).toThrow('verify-full')
  }
  vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0')
  expect(() => databaseTransportUrl(verified)).toThrow('Node certificate verification')
})

test('retains the configured transport by default and rejects a malformed strict setting', () => {
  vi.stubEnv('WRONGFORM_DATABASE_TLS_REQUIRED', undefined)
  expect(databaseTransportUrl(direct)).toBe(direct)
  vi.stubEnv('WRONGFORM_DATABASE_TLS_REQUIRED', 'false')
  expect(databaseTransportUrl(direct)).toBe(direct)
  vi.stubEnv('WRONGFORM_DATABASE_TLS_REQUIRED', 'yes')
  expect(() => databaseTransportUrl(direct)).toThrow('WRONGFORM_DATABASE_TLS_REQUIRED')
})
