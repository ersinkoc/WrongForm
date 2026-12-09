import { isAbsolute } from 'node:path'

export function databaseTransportUrl(connection: string): string {
  const required = process.env.WRONGFORM_DATABASE_TLS_REQUIRED
  if (required === undefined || required === 'false') return connection
  if (required !== 'true') throw new Error('WRONGFORM_DATABASE_TLS_REQUIRED must be true or false')
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Verified PostgreSQL TLS requires Node certificate verification')
  }

  const url = URL.parse(connection)
  const params = url?.searchParams
  const root = params?.get('sslrootcert')
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || /[%,/\\]/u.test(url.hostname)
    || url.pathname.length < 2 || url.hash
    || !params || params.get('sslmode') !== 'verify-full' || !root || !isAbsolute(root) || root.includes('\0')
    || [...params.keys()].some(key => params.getAll(key).length !== 1 || ['ssl', 'host', 'hostaddr', 'service'].includes(key))) {
    throw new Error('A direct PostgreSQL URL with sslmode=verify-full and an absolute sslrootcert path is required')
  }
  return connection
}
