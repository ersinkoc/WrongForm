import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { installationPublicUrlSchema, WfError } from '@wrongform/kernel'
import { postgresDriver } from '@wrongform/postgres/runtime'
import { bootstrapInstallation, createInstallationKeys } from './installation.js'

interface ContainerInstallationOptions {
  readonly settingsDirectory: string
  readonly pluginDirectory: string
  readonly installationUrl: string | undefined
  readonly publicUrl: string | undefined
  /** Contents of `/proc/self/mountinfo`. */
  readonly mounts: string
}

async function assertUnusedDatabase(installationUrl: string): Promise<void> {
  const pool = postgresDriver({ url: installationUrl, max: 1 })
  try {
    const [row] = await pool.query("SELECT pg_catalog.to_regclass('core.installation_settings') IS NOT NULL AS used")
    if (row?.used !== false) {
      throw new WfError('config.master_key_missing', 'This database already belongs to an installation, but its master key is not in the volume. Attach the original volume or restore it from a backup')
    }
  } finally { await pool.close() }
}

/** Creates or upgrades the installation from inside the application container. Running it again keeps the existing keys. */
export async function prepareContainerInstallation(options: ContainerInstallationOptions): Promise<void> {
  const { settingsDirectory, pluginDirectory, installationUrl, publicUrl, mounts } = options
  if (!installationUrl || !['postgres:', 'postgresql:'].includes(URL.parse(installationUrl)?.protocol ?? '')) {
    throw new WfError('config.database_url', 'DATABASE_URL must be a PostgreSQL URL')
  }
  if (!installationPublicUrlSchema.safeParse(publicUrl).success) {
    throw new WfError('config.public_url', 'WRONGFORM_PUBLIC_URL must be the address of this installation, for example https://forms.example.org')
  }
  // The keys and uploads would be lost with the container, and stored secrets could never be decrypted again.
  if (!mounts.split('\n').some(line => line.split(' ')[4] === settingsDirectory)) {
    throw new WfError('config.volume_missing', `Mount a persistent volume at ${settingsDirectory}`)
  }
  const hasKey = await access(join(settingsDirectory, 'master-key')).then(() => true, (error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  })
  if (!hasKey) await assertUnusedDatabase(installationUrl)
  await createInstallationKeys(settingsDirectory)
  await bootstrapInstallation({ settingsDirectory, pluginDirectory, installationUrl, publicUrl })
}
