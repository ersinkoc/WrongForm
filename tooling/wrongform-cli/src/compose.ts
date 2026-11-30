import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { argv, stderr } from 'node:process'
import { WfError } from '@wrongform/kernel'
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
  } else {
    throw new WfError('validation.compose_command', 'Expected a Compose installation command')
  }
} catch (error) {
  const code = error instanceof WfError ? ` (${error.code})` : ''
  stderr.write(`WrongForm Compose installation failed${code}\n`)
  process.exitCode = 1
}
