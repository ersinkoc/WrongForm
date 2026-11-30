import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { stdout } from 'node:process'
import { fileURLToPath } from 'node:url'
import { detectFormat, jsonParser, loadTypeScriptSource } from '@oxog/config'
import { createDatabasePools, createJsonLogWriter, opaqueTokenSchema, parseWrongformConfig, WfError } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor, SubscribeOutbox, WrongformConfig } from '@wrongform/kernel'
import { startConfiguredServer } from './configured-server.js'
import type { ConfiguredServerOptions } from './configured-server.js'
import { firstPartyCorePackages } from './core-packages.js'
import { runServerProcess } from './main.js'

export interface CliInfrastructure {
  readonly driver: DatabaseDriver
  readonly queue: (url: string, reportFailure: () => void) => ConfiguredServerOptions['queue'] & { close(): Promise<void> }
  readonly subscribe: (url: string) => SubscribeOutbox
}

interface ServeOptions {
  readonly 'config-file': string
  readonly directory?: string
  readonly mode?: WrongformConfig['mode']
  readonly host: string
  readonly port: number
  readonly 'admin-directory'?: string
  readonly 'browser-directory'?: string
  readonly 'setup-key-file'?: string
}

const probeTenant = 'tnt_00000000000000000000000000'

async function loadConfig(path: string, mode?: WrongformConfig['mode']): Promise<WrongformConfig> {
  let input: unknown
  try {
    input = detectFormat(path) === 'typescript' ? await loadTypeScriptSource(path) : jsonParser.parse(await readFile(path, 'utf8'), path)
  } catch {
    throw new WfError('validation.server_config_file', 'The deployment configuration could not be read')
  }
  const config = parseWrongformConfig(input)
  return mode === undefined ? config : { ...config, mode }
}

async function verifyDatabaseTarget(installer: DatabasePool, runtime: DatabasePools): Promise<void> {
  // PostgreSQL advisory locks are local to one database, even when connection hostnames differ.
  const key = randomBytes(8).readBigInt64BE()
  await installer.transaction(async tx => {
    await tx.query('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)', [key])
    const sameDatabase = async (sql: SqlExecutor) => {
      const [row] = await sql.query('SELECT NOT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS matches', [key])
      return row?.matches === true
    }
    if (!await runtime.withPlatform('migrations', sameDatabase) || !await runtime.withTenant(probeTenant, sameDatabase)) {
      throw new WfError('db.database_mismatch', 'The installation, application and platform connections must use the same database')
    }
  })
}

async function readSetupKeyDigest(path: string): Promise<Uint8Array> {
  const invalid = new WfError('validation.setup_key_file', 'The installation key file must contain a canonical 32-byte Base64URL key')
  const raw = await readFile(path, 'utf8').catch(() => { throw invalid })
  const key = opaqueTokenSchema.safeParse(raw.replace(/\r?\n$/u, ''))
  if (!key.success) throw invalid
  return createHash('sha256').update(key.data).digest()
}

async function listener(options: ServeOptions, mode: WrongformConfig['mode']): Promise<ConfiguredServerOptions['http']> {
  if (mode === 'worker') return undefined
  const admin = options['admin-directory']
  if (!admin) throw new WfError('validation.server_http', 'HTTP modes require the admin distribution directory')
  const setupKeyFile = options['setup-key-file']
  return { hostname: options.host, port: options.port, adminDirectory: resolve(admin),
    ...(setupKeyFile !== undefined && { setupKeyDigest: await readSetupKeyDigest(setupKeyFile) }),
    browserDirectory: resolve(options['browser-directory'] ?? fileURLToPath(new URL('./browser-assets/', import.meta.url))) }
}

async function start(infrastructure: CliInfrastructure, installationUrl: string, config: WrongformConfig, directory: string,
  http: ConfiguredServerOptions['http'], signal: AbortSignal) {
  const platformUrl = config.database.platformUrl
  if (!platformUrl) throw new WfError('validation.server_platform_database', 'The platform role connection is required')
  signal.throwIfAborted()
  const installationPool = infrastructure.driver({ url: installationUrl, max: 1 })
  const logWriter = createJsonLogWriter()
  let database: DatabasePools | undefined
  let queue: ReturnType<CliInfrastructure['queue']>
  let subscribe: SubscribeOutbox
  const close = async () => {
    try { await database?.close() } finally { await installationPool.close() }
  }
  try {
    database = await createDatabasePools(config.database, infrastructure.driver)
    signal.throwIfAborted()
    await verifyDatabaseTarget(installationPool, database)
    signal.throwIfAborted()
    subscribe = infrastructure.subscribe(platformUrl)
    queue = infrastructure.queue(platformUrl, () => logWriter.error({}, 'WrongForm PostgreSQL queue error'))
  } catch (error) {
    try { await close() } catch (cleanup) { throw new AggregateError([error, cleanup], 'Server connection setup and cleanup failed', { cause: cleanup }) }
    throw error
  }
  return startConfiguredServer({ config, directory, database, installationPool, queue, subscribe,
    ...(http && { http }), corePackages: firstPartyCorePackages(),
    closeInfrastructure: async () => { try { await queue.close() } finally { await close() } },
    logWriter, hookLogger: logWriter,
  }, signal)
}

export async function serveFromCli(infrastructure: CliInfrastructure, options: ServeOptions, installationUrl: () => Promise<string>): Promise<void> {
  let mode: WrongformConfig['mode'] = 'all'
  await runServerProcess(async signal => {
    const config = await loadConfig(options['config-file'], options.mode)
    mode = config.mode
    const directory = resolve(options.directory ?? dirname(options['config-file']))
    const http = await listener(options, config.mode)
    return start(infrastructure, await installationUrl(), config, directory, http, signal)
  }, server => stdout.write(`${JSON.stringify({ mode, port: server.address?.port ?? null })}\n`))
}
