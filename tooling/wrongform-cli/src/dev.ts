import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WfError } from '@wrongform/kernel'
import { PostgresJobQueue, postgresDriver, postgresOutboxSubscriber, postgresRealtimeSubscriber } from '@wrongform/postgres/runtime'
import { runWrongformCli } from '@wrongform/server/cli'
import { bootstrapInstallation, createInstallationKeys } from './installation.js'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const pluginDirectory = join(root, 'deploy')
const settingsDirectory = join(homedir(), '.local', 'state', 'wrongform', 'workspace')
const installationUrl = 'postgres://wrongform:wrongform@127.0.0.1:5433/wrongform'
const publicUrl = 'http://127.0.0.1:5173'

try {
  const compose = spawn('docker', ['compose', '-f', 'docker-compose.dev.yml', '-p', 'wrongform-workspace',
    'up', '-d', '--wait', 'postgres'], {
    cwd: root, env: { ...process.env, WRONGFORM_DEV_DB_PORT: '5433' }, stdio: 'inherit',
  })
  const [code] = await once(compose, 'exit')
  if (code !== 0) throw new WfError('db.development_compose', 'Development PostgreSQL did not start')

  await mkdir(settingsDirectory, { recursive: true, mode: 0o700 })
  await createInstallationKeys(settingsDirectory)
  await bootstrapInstallation({ settingsDirectory, pluginDirectory, installationUrl, publicUrl })
  const setupKey = join(settingsDirectory, 'setup-key')
  process.stdout.write(`Admin ${publicUrl}/admin/\nInstallation key file ${setupKey}\n`)
  await runWrongformCli({
    driver: postgresDriver,
    queue: (url, reportFailure) => new PostgresJobQueue(url, reportFailure),
    subscribe: postgresOutboxSubscriber,
    realtime: postgresRealtimeSubscriber,
  }, ['serve', '--host', '127.0.0.1', '--port', '3000',
    '--config-file', join(settingsDirectory, 'config.json'),
    '--database-url-file', join(settingsDirectory, 'installation-url'),
    '--setup-key-file', setupKey,
    '--directory', pluginDirectory,
    '--admin-directory', join(root, 'apps/admin/dist'),
    '--runtime-directory', join(root, 'apps/runtime/dist'),
  ])
} catch (error) {
  const code = error instanceof WfError ? ` (${error.code})` : ''
  process.stderr.write(`WrongForm development startup failed${code}\n`)
  process.exitCode = 1
}
