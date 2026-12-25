import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { argv, env, stderr } from 'node:process'
import { WfError } from '@wrongform/kernel'
import { prepareContainerInstallation } from './container.js'
import { bootstrapInstallation, createInstallationKeys, writeSecret } from './installation.js'

const settingsDirectory = '/var/lib/wrongform'
const postgresPasswordFile = '/var/lib/wrongform-postgres/password'

try {
  if (argv[2] === 'credentials') {
    await writeSecret(postgresPasswordFile, randomBytes(32).toString('base64url'), true)
    await createInstallationKeys(settingsDirectory)
  } else if (argv[2] === 'bootstrap') {
    const installer = new URL('postgres://wrongform@postgres:5432/wrongform')
    installer.password = await readFile(postgresPasswordFile, 'utf8')
    await bootstrapInstallation({ settingsDirectory, pluginDirectory: process.cwd(), installationUrl: installer.href, publicUrl: argv[3] })
  } else if (argv[2] === 'container') {
    await prepareContainerInstallation({ settingsDirectory, pluginDirectory: process.cwd(), installationUrl: env.DATABASE_URL,
      publicUrl: env.WRONGFORM_PUBLIC_URL, mounts: await readFile('/proc/self/mountinfo', 'utf8') })
  } else {
    throw new WfError('validation.compose_command', 'Expected an installation command')
  }
} catch (error) {
  // Driver messages can name the database host or user, so only WrongForm's own messages are shown.
  const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? ` (${error.code})` : ''
  stderr.write(`WrongForm installation failed${code}${error instanceof WfError ? `: ${error.message}` : ''}\n`)
  process.exitCode = 1
}
