import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { stdout } from 'node:process'
import { fileURLToPath } from 'node:url'
import { createDatabasePools, createJsonLogWriter, loadWrongformConfig, opaqueTokenSchema, WfError } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor, SubscribeOutbox, WrongformConfig } from '@wrongform/kernel'
import { startConfiguredServer } from './configured-server.js'
import type { ConfiguredServerOptions } from './configured-server.js'
import { firstPartyCorePackages } from './core-packages.js'
import { runServerProcess } from './main.js'

export interface CliInfrastructure {
  readonly driver: DatabaseDriver
  readonly queue: (url: string, reportFailure: () => void) => ConfiguredServerOptions['queue'] & { close(): Promise<void> }
  readonly subscribe: (url: string) => SubscribeOutbox
  readonly realtime?: (url: string) => NonNullable<ConfiguredServerOptions['realtime']>
}

interface ServeOptions {
  readonly 'config-file'?: string
  readonly directory?: string
  readonly mode?: WrongformConfig['mode']
  readonly host: string
  readonly port: number
  readonly 'admin-directory'?: string
  readonly 'runtime-directory'?: string
  readonly 'browser-directory'?: string
  readonly 'setup-key-file'?: string
  readonly 'worker-readiness-socket'?: string
  readonly 'metrics-port'?: number
  readonly 'metrics-token-file'?: string
}

const probeTenant = 'tnt_00000000000000000000000000'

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

async function readKeyDigest(path: string, invalid: WfError): Promise<Uint8Array> {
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
  const runtime = options['runtime-directory']
  const setupKeyDigest = setupKeyFile === undefined ? undefined : await readKeyDigest(setupKeyFile,
    new WfError('validation.setup_key_file', 'The installation key file must contain a canonical 32-byte Base64URL key'))
  return { hostname: options.host, port: options.port, adminDirectory: resolve(admin),
    ...(runtime && { runtimeDirectory: resolve(runtime) }),
    ...(setupKeyDigest && { setupKeyDigest }),
    browserDirectory: resolve(options['browser-directory'] ?? fileURLToPath(new URL('./browser-assets/', import.meta.url))) }
}

async function metricsSettings(options: ServeOptions, mode: WrongformConfig['mode']): Promise<ConfiguredServerOptions['metrics']> {
  const { 'metrics-port': port, 'metrics-token-file': path } = options
  if (port === undefined && path === undefined) return undefined
  if (port === undefined || path === undefined || mode === 'worker' || port === options.port) {
    throw new WfError('validation.metrics_listener', 'A private metrics listener requires a different API port and a token file')
  }
  const tokenDigest = await readKeyDigest(path,
    new WfError('validation.metrics_token_file', 'The metrics token file must contain a canonical 32-byte Base64URL key'))
  return { hostname: options.host, port, tokenDigest }
}

async function start(infrastructure: CliInfrastructure, installationUrl: string, config: WrongformConfig, directory: string,
  http: ConfiguredServerOptions['http'], signal: AbortSignal, extra: Pick<ConfiguredServerOptions, 'workerReadinessSocket' | 'metrics'>) {
  const platformUrl = config.database.platformUrl
  if (!platformUrl) throw new WfError('validation.server_platform_database', 'The platform role connection is required')
  signal.throwIfAborted()
  const logWriter = createJsonLogWriter()
  const installationPool = infrastructure.driver({ url: installationUrl, max: 1 })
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
    ...(http && infrastructure.realtime && { realtime: infrastructure.realtime(platformUrl) }),
    ...(http && { http }), corePackages: firstPartyCorePackages(),
    ...extra,
    closeInfrastructure: async () => { try { await queue.close() } finally { await close() } },
    logWriter, hookLogger: logWriter,
  }, signal)
}

export async function serveFromCli(infrastructure: CliInfrastructure, options: ServeOptions, installationUrl: () => Promise<string>): Promise<void> {
  let mode: WrongformConfig['mode'] = 'all'
  await runServerProcess(async signal => {
    const file = options['config-file']
    const directory = resolve(options.directory ?? (file === undefined ? '.' : dirname(file)))
    const loaded = await loadWrongformConfig({ directory, ...(file !== undefined && { file }) })
    const config = options.mode === undefined ? loaded : { ...loaded, mode: options.mode }
    mode = config.mode
    const workerReadinessSocket = options['worker-readiness-socket']
    if (workerReadinessSocket !== undefined && (mode !== 'worker' || process.platform !== 'linux')) {
      throw new WfError('validation.worker_readiness_socket', 'A readiness socket requires a Linux worker process')
    }
    const http = await listener(options, config.mode)
    const metrics = await metricsSettings(options, config.mode)
    return start(infrastructure, await installationUrl(), config, directory, http, signal, {
      ...(workerReadinessSocket && { workerReadinessSocket }), ...(metrics && { metrics }),
    })
  }, server => stdout.write(`${JSON.stringify({ mode, port: server.address?.port ?? null })}\n`))
}
