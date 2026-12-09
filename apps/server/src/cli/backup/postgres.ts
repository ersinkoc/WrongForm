import { WfError } from '@wrongform/kernel'

const connectionOptions = new Set(['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'connect_timeout'])

export function normalizeBackupConnection(connection: string) {
  const url = new URL(connection)
  const hostname = url.hostname.replace(/^\[|\]$/gu, '')
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !hostname || /[%,/\\]/u.test(hostname)
    || !url.username || url.pathname.length < 2 || url.hash
    || [...url.searchParams.keys()].some(key => !connectionOptions.has(key) || url.searchParams.getAll(key).length !== 1)) {
    throw new WfError('backup.connection_invalid', 'Use a direct PostgreSQL URL with an explicit user and database')
  }
  url.port ||= '5432'
  if (!url.searchParams.has('sslmode')) {
    const hasCertificates = ['sslcert', 'sslkey', 'sslrootcert'].some(key => url.searchParams.has(key))
    url.searchParams.set('sslmode', hasCertificates ? 'require' : 'prefer')
  }
  return url.href
}

export function postgresEnvironment(connection: string): NodeJS.ProcessEnv {
  const url = new URL(connection)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('PG')))
  const params = [
    ['PGHOST', url.hostname.replace(/^\[|\]$/gu, '')],
    ['PGPORT', url.port],
    ['PGDATABASE', decodeURIComponent(url.pathname.slice(1))],
    ['PGUSER', decodeURIComponent(url.username)],
    ['PGPASSWORD', decodeURIComponent(url.password)],
    ['PGSSLMODE', url.searchParams.get('sslmode')],
    ['PGSSLROOTCERT', url.searchParams.get('sslrootcert')],
    ['PGSSLCERT', url.searchParams.get('sslcert')],
    ['PGSSLKEY', url.searchParams.get('sslkey')],
    ['PGCONNECT_TIMEOUT', url.searchParams.get('connect_timeout')],
  ] as const
  for (const [key, value] of params) if (value) env[key] = value
  if (env.PGSSLMODE === 'verify-full') env.PGGSSENCMODE = 'disable'
  env.PGAPPNAME = 'wrongform-backup'
  return env
}
