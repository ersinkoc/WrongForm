import { readFile } from 'node:fs/promises'
import { postgresDriver } from '@wrongform/postgres/runtime'

async function checkConnections() {
  const [installationUrl, configJson] = await Promise.all([
    readFile('/var/lib/wrongform/installation-url', 'utf8'),
    readFile('/var/lib/wrongform/config.json', 'utf8'),
  ])
  const { database } = JSON.parse(configJson)
  const connections = [
    { url: new URL(installationUrl), role: 'wrongform', superuser: true, bypassRls: true },
    { url: new URL(database.url), role: 'wrongform_app', superuser: false, bypassRls: false },
    { url: new URL(database.platformUrl), role: 'wrongform_platform', superuser: false, bypassRls: true },
  ]
  const passwords = new Set()
  for (const { url, role } of connections) {
    const bytes = Buffer.from(url.password, 'base64url')
    if (url.username !== role || bytes.length !== 32 || bytes.toString('base64url') !== url.password) {
      return 'Unexpected generated PostgreSQL credential format'
    }
    passwords.add(url.password)
  }
  if (passwords.size !== connections.length) return 'Generated PostgreSQL credentials are shared'

  for (const { url, role, superuser, bypassRls } of connections) {
    const pool = postgresDriver({ url: url.href, max: 1 })
    try {
      const [identity] = await pool.query(
        'SELECT rolname, rolsuper, rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = current_user',
      )
      if (identity?.rolname !== role || identity.rolsuper !== superuser || identity.rolbypassrls !== bypassRls) {
        return 'Unexpected PostgreSQL session identity or role permissions'
      }
    } finally {
      await pool.close()
    }
  }
}

const failure = await checkConnections().catch(() => 'Could not verify the packaged PostgreSQL connections')
if (failure) {
  process.stderr.write(failure + '\n')
  process.exitCode = 1
}
