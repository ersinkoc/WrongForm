import { readFile } from 'node:fs/promises'
import { stdin, stdout } from 'node:process'
import { CLIError, CLIImplementation } from '@oxog/cli'
import { v } from '@oxog/vld'
import { createFirstPlatformAdmin, WfError } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePool } from '@wrongform/kernel'

const maxPasswordBytes = 4 * 1_024 + 2
const adminOptions = v.object({ 'database-url-file': v.string().min(1), email: v.string().min(1), name: v.string().min(1) })
const databaseUrl = v.string().trim().refine(value => {
  const endpoint = URL.parse(value)
  return endpoint !== null && Boolean(endpoint.hostname) && ['postgres:', 'postgresql:'].includes(endpoint.protocol)
}, 'Expected a PostgreSQL connection URL.')

async function readPassword(input: AsyncIterable<Uint8Array>): Promise<string> {
  const invalid = new CLIError('Provide one line of UTF-8 password text on stdin', 'INVALID_PASSWORD')
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of input) {
    length += chunk.byteLength
    if (length > maxPasswordBytes) throw invalid
    chunks.push(chunk)
  }
  let password: string
  try { password = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)).replace(/\r?\n$/u, '') }
  catch { throw invalid }
  if (/[\r\n\0]/u.test(password)) throw invalid
  return password
}

async function readDatabaseUrl(path: string): Promise<string> {
  const raw = await readFile(path, 'utf8').catch(() => {
    throw new CLIError('Could not read the database URL file', 'DATABASE_URL_FILE')
  })
  const parsed = databaseUrl.safeParse(raw)
  if (!parsed.success) throw new CLIError('The database URL file must contain a PostgreSQL URL', 'INVALID_DATABASE_URL')
  return parsed.data
}

function provisioningError(error: unknown): CLIError {
  if (error instanceof WfError) {
    switch (error.code) {
      case 'validation.platform_admin':
      case 'conflict.platform_admin_email':
      case 'conflict.platform_admin_exists': return new CLIError(error.message, error.code)
    }
  }
  return new CLIError('Could not create the platform administrator. Check database access and migrations.', 'PLATFORM_ADMIN_FAILED')
}

export async function runWrongformCli(driver: DatabaseDriver, args = process.argv.slice(2)): Promise<void> {
  const cli = new CLIImplementation({ name: 'wrongform', description: 'WrongForm installation commands', strict: true })
  cli.command('create-platform-admin')
    .describe('Create the first platform administrator using a password from stdin')
    .option('--database-url-file <path>', 'File containing the PostgreSQL installation connection URL', { required: true })
    .option('--email <address>', 'Administrator email', { required: true })
    .option('--name <name>', 'Administrator name', { required: true })
    .action(async ({ options }) => {
      const parsed = adminOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Database URL file, email and name are required', 'INVALID_OPTIONS')
      const { 'database-url-file': path, email, name } = parsed.data
      const url = await readDatabaseUrl(path)
      const password = await readPassword(stdin)
      let pool: DatabasePool | undefined
      let result: { readonly id: string }
      try {
        pool = driver({ url, max: 1 })
        result = await createFirstPlatformAdmin(pool, { email, name, password })
      } catch (error) {
        throw provisioningError(error)
      } finally {
        await pool?.close().catch(() => {
          throw new CLIError('Could not close the installation database connection', 'DATABASE_CLOSE_FAILED')
        })
      }
      stdout.write(`${result.id}\n`)
    })
  await cli.runAsync(args.includes('--help') || args.includes('-h') ? [] : args)
}
