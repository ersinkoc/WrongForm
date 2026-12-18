import { hkdfSync, randomBytes } from 'node:crypto'
import { link, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWrongformConfig, readLockedPluginInstallations, runCoreMigrations, WfError } from '@wrongform/kernel'
import { postgresDriver } from '@wrongform/postgres/runtime'

export async function writeSecret(path: string, value: string, onlyFirst = false): Promise<void> {
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(value, 'utf8')
    } finally {
      await file.close()
    }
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

export async function createInstallationKeys(directory: string): Promise<void> {
  await writeSecret(join(directory, 'master-key'), randomBytes(32).toString('base64'), true)
  await writeSecret(join(directory, 'setup-key'), randomBytes(32).toString('base64url'), true)
}

interface InstallationOptions {
  readonly settingsDirectory: string
  readonly pluginDirectory: string
  readonly installationUrl: string
  readonly publicUrl: string | undefined
}

export async function bootstrapInstallation({ settingsDirectory, pluginDirectory, installationUrl, publicUrl }: InstallationOptions): Promise<void> {
  const [masterKey, plugins] = await Promise.all([
    readFile(join(settingsDirectory, 'master-key'), 'utf8'), readLockedPluginInstallations(pluginDirectory),
  ])
  const key = Buffer.from(masterKey, 'base64')
  const passwordFor = (role: string) => Buffer.from(hkdfSync('sha256', key, '', `wrongform/compose/postgres/${role}`, 32)).toString('base64url')
  const appPassword = passwordFor('wrongform_app')
  const platformPassword = passwordFor('wrongform_platform')
  function connectionUrl(role: string, password: string) {
    const url = new URL(installationUrl)
    url.username = role
    url.password = password
    return url.href
  }
  const config = parseWrongformConfig({ publicUrl, masterKey, plugins, storage: { default: 'local', localRoot: join(settingsDirectory, 'files') },
    database: { url: connectionUrl('wrongform_app', appPassword), platformUrl: connectionUrl('wrongform_platform', platformPassword) } })
  const pool = postgresDriver({ url: installationUrl, max: 1 })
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
  await writeSecret(join(settingsDirectory, 'installation-url'), installationUrl)
  await writeSecret(join(settingsDirectory, 'config.json'), JSON.stringify(config))
}
