import { hkdfSync, randomBytes } from 'node:crypto'
import { link, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { argv, stderr } from 'node:process'
import { parseWrongformConfig, readLockedPluginInstallations, runCoreMigrations, WfError } from '@wrongform/kernel'
import { postgresDriver } from '@wrongform/postgres'

const installationDirectory = '/var/lib/wrongform'
const masterKeyFile = join(installationDirectory, 'master-key')
const postgresPasswordFile = '/var/lib/wrongform-postgres/password'

async function writeSecret(path: string, value: string, onlyFirst = false): Promise<void> {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temporary, value, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    if (onlyFirst) {
      await link(temporary, path).catch((error: unknown) => {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') throw error
      })
    } else {
      await rename(temporary, path)
    }
  } finally {
    await rm(temporary, { force: true })
  }
}

function connectionUrl(role: string, password: string): string {
  const url = new URL('postgres://postgres:5432/wrongform')
  url.username = role
  url.password = password
  return url.href
}

async function bootstrap(publicUrl: string | undefined): Promise<void> {
  const [masterKey, installerPassword, plugins] = await Promise.all([
    readFile(masterKeyFile, 'utf8'), readFile(postgresPasswordFile, 'utf8'), readLockedPluginInstallations(process.cwd()),
  ])
  const key = Buffer.from(masterKey, 'base64')
  const passwordFor = (role: string) => Buffer.from(hkdfSync('sha256', key, '', `wrongform/compose/postgres/${role}`, 32)).toString('base64url')
  const appPassword = passwordFor('wrongform_app')
  const platformPassword = passwordFor('wrongform_platform')
  const config = parseWrongformConfig({ publicUrl, masterKey, plugins, storage: { default: 'local' },
    database: { url: connectionUrl('wrongform_app', appPassword), platformUrl: connectionUrl('wrongform_platform', platformPassword) } })
  const installer = connectionUrl('wrongform', installerPassword)
  const pool = postgresDriver({ url: installer, max: 1 })
  try {
    await runCoreMigrations(pool)
    await pool.transaction(async tx => {
      const [app] = await tx.query("SELECT pg_catalog.format('ALTER ROLE wrongform_app PASSWORD %L', $1::text) AS statement", [appPassword])
      const [platform] = await tx.query("SELECT pg_catalog.format('ALTER ROLE wrongform_platform PASSWORD %L', $1::text) AS statement", [platformPassword])
      if (typeof app?.statement !== 'string' || typeof platform?.statement !== 'string') {
        throw new WfError('db.bootstrap_roles', 'Could not prepare the database role changes')
      }
      await tx.query(app.statement)
      await tx.query(platform.statement)
    })
  } finally { await pool.close() }
  await writeSecret(join(installationDirectory, 'installation-url'), installer)
  await writeSecret(join(installationDirectory, 'config.json'), JSON.stringify(config))
}

try {
  if (argv[2] === 'credentials') {
    await writeSecret(postgresPasswordFile, randomBytes(32).toString('base64url'), true)
    await writeSecret(masterKeyFile, randomBytes(32).toString('base64'), true)
    await writeSecret(join(installationDirectory, 'setup-key'), randomBytes(32).toString('base64url'), true)
  } else if (argv[2] === 'bootstrap') {
    await bootstrap(argv[3])
  } else {
    throw new WfError('validation.compose_command', 'Expected a Compose installation command')
  }
} catch (error) {
  const code = error instanceof WfError ? ` (${error.code})` : ''
  stderr.write(`WrongForm Compose installation failed${code}\n`)
  process.exitCode = 1
}
