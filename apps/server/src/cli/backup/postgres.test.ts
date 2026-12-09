import { expect, test, vi } from 'vitest'
import { normalizeBackupConnection, postgresEnvironment } from './postgres.js'

test('supplies the verified connection policy explicitly to libpq backup tools', () => {
  vi.stubEnv('PGSSLMODE', 'disable')
  vi.stubEnv('PGSSLROOTCERT', '/unrelated.crt')
  try {
    const connection = normalizeBackupConnection('postgres://fixture@database.example.test/wrongform?sslmode=verify-full&sslrootcert=/run/db/ca.crt')
    expect(postgresEnvironment(connection)).toMatchObject({
      PGHOST: 'database.example.test', PGPORT: '5432', PGUSER: 'fixture', PGDATABASE: 'wrongform',
      PGSSLMODE: 'verify-full', PGSSLROOTCERT: '/run/db/ca.crt', PGGSSENCMODE: 'disable',
    })
  } finally { vi.unstubAllEnvs() }
})
