import { createReadStream } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import { stdin, stdout } from 'node:process'
import { CLIError, CLIImplementation } from '@oxog/cli'
import { v } from '@oxog/vld'
import { activateTenantDatabaseTarget, copyTenantArchives, copyTenantCollaboration, copyTenantCreationRequests, copyTenantDatasets, copyTenantDigitization, copyTenantEvents, copyTenantFiles, copyTenantForms, copyTenantPluginStorage, copyTenantRecipientState, copyTenantResponses, copyTenantRetention, copyTenantScripts, copyTenantWebhooks, copyTenantWorkflows, createDatabasePools, createFirstPlatformAdmin, databaseTargetRefSchema, identityVerificationSchema, resetAccountFactorsInDatabase, inspectTenantDatabaseTarget, loadInstallationKeys, loadWrongformConfig, magicLinkRequestSchema, migratePluginInstallation, PluginInstallations, preflightTenantDatabaseMove, readLockedPluginInstallations, reserveTenantDatabaseTarget, runCoreMigrations, tenantIdSchema, TenantResponseKeyStore, verifyTenantDatabaseCopy, WfError, withDedicatedDatabaseTarget } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePool, DatabasePools, InstallationKeys, WrongformConfig } from '@wrongform/kernel'
import { pluginInstallationsPage } from './api/schemas/platform-plugins.js'
import { exportAuditProof } from './cli/audit-export.js'
import { replaceMasterKey } from './cli/master-key-replacement.js'
import { auditProofHead, verifyAuditProof } from './cli/audit-verify.js'
import { createBackup } from './cli/backup/create.js'
import { normalizeBackupConnection } from './cli/backup/postgres.js'
import { restoreBackup } from './cli/backup/restore.js'
import { verifyBackup } from './cli/backup/verify.js'
import { backfillPartitionEventKeys, partitionEventCursor } from './cli/partition-event-keys.js'
import { copySubmissionEventBatch, cutoverSubmissionEvents, partitionEventBatchLimit, prepareSubmissionEventReference, prepareSubmissionEventShadow,
  submissionEventCutoverComplete, validateSubmissionEventReference, verifySubmissionEventShadow } from './cli/partition-event-shadow.js'
import { inspectPartitionTargets } from './cli/partition-inspect.js'
import { auditCutoverComplete, copyAuditBatch, cutoverAudit, prepareAuditShadow, protectAuditShadowChildren, verifyAuditShadow } from './cli/partition-audit-shadow.js'
import { backfillAuditEventKeys } from './cli/partition-audit-keys.js'
import { backfillOutboxEventKeys } from './cli/partition-outbox-keys.js'
import { copyOutboxBatch, cutoverOutbox, outboxCutoverComplete, prepareOutboxShadow, verifyOutboxShadow } from './cli/partition-outbox-shadow.js'
import { backfillSubmissionKeys, partitionSubmissionCursor } from './cli/partition-submission-keys.js'
import { copySubmissionBatch, prepareSubmissionShadow, submissionCutoverComplete, switchPreparedSubmissions, verifySubmissionShadow } from './cli/partition-submission-shadow.js'
import { prepareSubmissionRegistryReference, readSubmissionReferences, validateSubmissionRegistryReference } from './cli/partition-submission-references.js'
import { backfillWebhookDeliveryKeys, partitionWebhookCursor } from './cli/partition-webhook-keys.js'
import { copyWebhookBatch, cutoverWebhooks, prepareWebhookShadow, verifyWebhookShadow, webhookCutoverComplete } from './cli/partition-webhook-shadow.js'
import { prepareWebhookRegistryReference, validateWebhookRegistryReference, webhookRegistryReferences } from './cli/partition-webhook-references.js'
import { rotateResponseKey } from './cli/response-key-rotation.js'
import { firstPartyCorePackages } from './core-packages.js'
import { serveFromCli } from './serve-cli.js'
import type { CliInfrastructure } from './serve-cli.js'
import { createPrivacySubjectHash } from './services/gdpr/request-address.js'
import { createProtectedReceiptContact } from './services/notify/protected-receipt-contact.js'
import { inspectResponseProtectionBatch } from './services/submissions/inspect-response-protection.js'
import { createProtectedResponseValues } from './services/submissions/protected-values.js'
import { sealLegacyResponseBatch } from './services/submissions/seal-legacy-responses.js'
import { seedDemo } from './services/tenancy/demo-seed.js'

const maxPasswordBytes = 4 * 1_024 + 2
const connectionOptions = v.object({ 'database-url-file': v.string().min(1) })
const backupCreateOptions = connectionOptions.extend({ output: v.string().min(1) })
const backupRestoreOptions = connectionOptions.extend({ input: v.string().min(1) })
const partitionCopyOptions = connectionOptions.extend({
  limit: v.string().regex(/^[1-9][0-9]{0,2}$/u).transform(Number).pipe(partitionEventBatchLimit).exactOptional(),
})
const partitionEventOptions = partitionCopyOptions.extend({
  after: partitionEventCursor.exactOptional(),
})
const submissionKeyOptions = partitionCopyOptions.extend({ after: partitionSubmissionCursor.exactOptional() })
const submissionCopyOptions = partitionCopyOptions.extend({ all: v.boolean().exactOptional() })
const webhookKeyOptions = partitionCopyOptions.extend({ after: partitionWebhookCursor.exactOptional() })
const partitionTextCursorOptions = partitionCopyOptions.extend({ after: v.string().exactOptional() })
const auditExportOptions = connectionOptions.extend({ tenant: v.union([tenantIdSchema, v.literal('platform')]) })
const responseEncryptionOptions = v.object({ 'config-file': v.string().min(1), tenant: tenantIdSchema })
const tenantDatabaseConfigOptions = v.strictObject({ 'config-file': v.string().min(1) })
const tenantDatabaseOptions = tenantDatabaseConfigOptions.extend({ tenant: tenantIdSchema })
const tenantDatabaseTargetOptions = tenantDatabaseOptions.extend({ target: databaseTargetRefSchema })
const tenantDatabaseCopyOptions = tenantDatabaseTargetOptions.extend({ offline: v.literal(true) })
const tenantDatabaseMigrationOptions = tenantDatabaseConfigOptions.extend({
  target: databaseTargetRefSchema.exactOptional(), directory: v.string().min(1).exactOptional(),
})
const masterKeyReplacementOptions = v.strictObject({
  'config-file': v.string().min(1), 'new-key-file': v.string().min(1), offline: v.literal(true),
})
const responseRotationOptions = responseEncryptionOptions.extend({
  'current-version': v.string().regex(/^[1-9][0-9]{0,9}$/u).transform(Number).refine(version => version <= 2_147_483_647),
})
const responseBatchOptions = {
  limit: v.string().regex(/^[1-9][0-9]{0,2}$/u).transform(Number).refine(limit => limit <= 200).exactOptional(),
  after: v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u).exactOptional(),
}
const legacySealOptions = responseEncryptionOptions.extend(responseBatchOptions)
const encryptionInspectOptions = connectionOptions.extend({ tenant: tenantIdSchema, ...responseBatchOptions })
const auditVerifyOptions = v.object({ 'expected-head': auditProofHead.exactOptional() })
const adminOptions = connectionOptions.extend({ email: v.string().min(1), name: v.string().min(1) })
const factorResetOptions = connectionOptions.extend({ email: magicLinkRequestSchema.shape.email, verification: identityVerificationSchema })
const demoOptions = connectionOptions.extend({ 'owner-email': magicLinkRequestSchema.shape.email.exactOptional() })
const migrateOptions = connectionOptions.extend({ directory: v.string().min(1).exactOptional() })
const serveOptions = migrateOptions.extend({
  'config-file': v.string().min(1).exactOptional(), mode: v.enum(['api', 'worker', 'all']).exactOptional(),
  host: v.string().min(1), port: v.number().int().min(0).max(65_535),
  'admin-directory': v.string().min(1).exactOptional(), 'browser-directory': v.string().min(1).exactOptional(),
  'runtime-directory': v.string().min(1).exactOptional(), 'setup-key-file': v.string().min(1).exactOptional(),
  'worker-readiness-socket': v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u).exactOptional(),
  'metrics-port': v.number().int().min(1).max(65_535).exactOptional(),
  'metrics-token-file': v.string().min(1).exactOptional(),
})
const connectionFlag = '--database-url-file <path>'
const connectionDescription = 'File containing the PostgreSQL installation connection URL'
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

async function readMasterKey(path: string): Promise<Buffer> {
  const raw = await readFile(path, 'utf8').catch(() => {
    throw new CLIError('Could not read the new master key file', 'MASTER_KEY_FILE')
  })
  const encoded = raw.replace(/\r?\n$/u, '')
  const key = Buffer.from(encoded, 'base64')
  if (key.byteLength !== 32 || key.toString('base64') !== encoded) {
    throw new CLIError('The new master key file must contain 32 random bytes in Base64', 'INVALID_MASTER_KEY')
  }
  return key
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

async function withDatabase<T>(driver: DatabaseDriver, path: string, run: (pool: DatabasePool, url: string) => Promise<T>,
  describeError: (error: unknown) => CLIError, normalizeUrl?: (url: string) => string): Promise<T> {
  const resolved = await readDatabaseUrl(path)
  let pool: DatabasePool | undefined
  try {
    const url = normalizeUrl ? normalizeUrl(resolved) : resolved
    pool = driver({ url, max: 1 })
    return await run(pool, url)
  } catch (error) {
    throw error instanceof CLIError ? error : describeError(error)
  } finally {
    await pool?.close().catch(() => {
      throw new CLIError('Could not close the installation database connection', 'DATABASE_CLOSE_FAILED')
    })
  }
}

async function withResponseEncryptionConfig<T>(driver: DatabaseDriver, file: string,
  run: (database: DatabasePools, masterKey: InstallationKeys) => Promise<T>): Promise<T> {
  const config = await loadWrongformConfig({ directory: dirname(resolve(file)), file: resolve(file) })
  const { url, platformUrl } = config.database
  if (!platformUrl) throw new WfError('validation.server_platform_database', 'The platform role connection is required')
  const database = await createDatabasePools({ url, platformUrl, poolSize: 1 }, driver)
  const masterKey = Buffer.from(config.masterKey, 'base64')
  try {
    return await run(database, await loadInstallationKeys(database, masterKey))
  } finally {
    masterKey.fill(0)
    await database.close()
  }
}

async function withTenantDatabaseConfig<T>(driver: DatabaseDriver, file: string,
  run: (primary: DatabasePools, config: WrongformConfig) => Promise<T>): Promise<T> {
  const path = resolve(file)
  const config = await loadWrongformConfig({ directory: dirname(path), file: path })
  const { url, platformUrl } = config.database
  if (!platformUrl) throw new WfError('validation.server_platform_database', 'The platform role connection is required')
  const primary = await createDatabasePools({ url, platformUrl, poolSize: 1 }, driver)
  try { return await run(primary, config) } finally { await primary.close() }
}

function platformDatabase(pool: DatabasePool): Pick<DatabasePools, 'withPlatform'> {
  return {
    withPlatform(_operation, run) {
      return pool.transaction(async sql => {
        await sql.query('SET LOCAL ROLE wrongform_platform')
        return run(sql)
      })
    },
  }
}

function installationFailure(message: string, error: unknown): CLIError {
  return new CLIError(error instanceof WfError ? `${message} (${error.code})` : message, 'INSTALLATION_FAILED')
}

export async function runWrongformCli(infrastructure: CliInfrastructure, args = process.argv.slice(2)): Promise<void> {
  const { driver } = infrastructure
  const cli = new CLIImplementation({ name: 'wrongform', description: 'WrongForm installation commands', strict: true })
  cli.command('serve')
    .describe('Start the API, worker or combined server')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--config-file <path>', 'JSON or TypeScript deployment configuration file')
    .option('--directory <path>', 'Plugin installation directory')
    .option('--mode <name>', 'Override the configured mode with api, worker or all')
    .option('--host <name>', 'HTTP listener address', { default: '127.0.0.1' })
    .option('--port <number>', 'HTTP listener port', { default: 3000 })
    .option('--admin-directory <path>', 'Admin application distribution directory')
    .option('--runtime-directory <path>', 'Respondent application distribution directory')
    .option('--browser-directory <path>', 'Override the shared browser distribution directory')
    .option('--setup-key-file <path>', 'Enable browser setup using the key stored in this file')
    .option('--worker-readiness-socket <name>', 'Open an abstract Unix readiness socket for a Linux worker')
    .option('--metrics-port <number>', 'Private metrics listener port', { type: 'number' })
    .option('--metrics-token-file <path>', 'Opaque bearer token file for the private metrics listener')
    .action(async ({ options }) => {
      const parsed = serveOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Invalid serve options', 'INVALID_OPTIONS')
      try {
        await serveFromCli(infrastructure, parsed.data, () => readDatabaseUrl(parsed.data['database-url-file']))
      } catch (error) {
        throw error instanceof CLIError ? error : installationFailure('Could not run the server', error)
      }
    })
  cli.command('create-platform-admin')
    .describe('Create the first platform administrator using a password from stdin')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--email <address>', 'Administrator email', { required: true })
    .option('--name <name>', 'Administrator name', { required: true })
    .action(async ({ options }) => {
      const parsed = adminOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Database URL file, email and name are required', 'INVALID_OPTIONS')
      const { 'database-url-file': path, email, name } = parsed.data
      const result = await withDatabase(driver, path, async pool => {
        const password = await readPassword(stdin)
        return createFirstPlatformAdmin(pool, { email, name, password })
      }, provisioningError)
      stdout.write(`${result.id}\n`)
    })
  cli.command('reset-account-factors')
    .describe('Remove the second factors and passkeys of an account after checking the person’s identity')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--email <address>', 'Account email', { required: true })
    .option('--verification <method>', 'How the identity was checked: in-person, video-call or known-phone', { required: true })
    .action(async ({ options }) => {
      const parsed = factorResetOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file, a valid email and a verification method are required', 'INVALID_OPTIONS')
      const { 'database-url-file': path, email, verification } = parsed.data
      const result = await withDatabase(driver, path, pool => resetAccountFactorsInDatabase(platformDatabase(pool), { email, verification }),
        error => installationFailure('Could not reset the account factors', error))
      stdout.write(`${JSON.stringify(result)}\n`)
    })
  cli.command('seed-demo')
    .describe('Create sample plans, a demo organization and an example form for an existing platform administrator')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--owner-email <address>', 'Email of the platform administrator who owns the demo organization')
    .action(async ({ options }) => {
      const parsed = demoOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional owner email are required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'],
        pool => seedDemo(platformDatabase(pool), parsed.data['owner-email']), error => installationFailure('Could not seed demo data', error))
      stdout.write(`${JSON.stringify(result)}\n`)
    })
  cli.command('migrate')
    .describe('Apply core migrations and migrations from an optional installation lock')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--directory <path>', 'Installation directory containing wrongform.plugins.lock.json')
    .action(async ({ options }) => {
      const parsed = migrateOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Invalid migration options', 'INVALID_OPTIONS')
      const { 'database-url-file': path, directory } = parsed.data
      const result = await withDatabase(driver, path, async pool => {
        if (directory === undefined) return { core: await runCoreMigrations(pool), plugins: {}, blocked: [] }
        const plugins = await readLockedPluginInstallations(directory)
        return migratePluginInstallation({ directory, plugins, corePackages: firstPartyCorePackages(),
          installationPool: pool, database: platformDatabase(pool) })
      }, error => installationFailure('Could not apply database migrations', error))
      stdout.write(`${JSON.stringify(result)}\n`)
    })
  const partitions = cli.command('partitions').describe('Prepare large-table partitioning')
  partitions.addCommand('inspect')
    .describe('Read table, foreign-key and unique-index information as JSON')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'], inspectPartitionTargets,
        error => installationFailure('Could not inspect partition targets', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('backfill-event-keys')
    .describe('Populate one bounded batch of legacy submission event identities')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum events to inspect, 1–500 (default 100)')
    .option('--after <id>', 'Resume after the event ID returned as next')
    .action(async ({ options }) => {
      const parsed = partitionEventOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch and cursor are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => backfillPartitionEventKeys(tx, limit, after)),
        error => installationFailure('Could not backfill submission event keys', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('backfill-outbox-keys')
    .describe('Populate one bounded batch of legacy outbox identities')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum events to inspect, 1–500 (default 100)')
    .option('--after <id>', 'Resume after the event ID returned as next')
    .action(async ({ options }) => {
      const parsed = partitionTextCursorOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch and cursor are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => backfillOutboxEventKeys(tx, limit, after)),
        error => installationFailure('Could not backfill outbox event keys', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('backfill-audit-keys')
    .describe('Populate one bounded batch of legacy audit identities')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to inspect, 1–500 (default 100)')
    .option('--after <id>', 'Resume after the audit ID returned as next')
    .action(async ({ options }) => {
      const parsed = partitionTextCursorOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch and cursor are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => backfillAuditEventKeys(tx, limit, after)),
        error => installationFailure('Could not backfill audit event keys', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('backfill-submission-keys')
    .describe('Populate one bounded batch of legacy response identities')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to inspect, 1–500 (default 100)')
    .option('--after <id>', 'Resume after the response ID returned as next')
    .action(async ({ options }) => {
      const parsed = submissionKeyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch and cursor are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => backfillSubmissionKeys(tx, limit, after)),
        error => installationFailure('Could not backfill response identities', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('prepare-audit')
    .describe('Prepare a private partitioned audit copy and mirror new records')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', prepareAuditShadow),
        error => installationFailure('Could not prepare audit partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('backfill-webhook-keys')
    .describe('Populate one bounded batch of legacy webhook delivery identities')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to inspect, 1–500 (default 100)')
    .option('--after <id>', 'Resume after the delivery ID returned as next')
    .action(async ({ options }) => {
      const parsed = webhookKeyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch and cursor are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => backfillWebhookDeliveryKeys(tx, limit, after)),
        error => installationFailure('Could not backfill webhook delivery identities', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('copy-audit')
    .describe('Copy one bounded batch from the active audit log to the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to copy, 1–500 (default 100)')
    .action(async ({ options }) => {
      const parsed = partitionCopyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100 } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => copyAuditBatch(tx, limit)),
        error => installationFailure('Could not copy audit records to prepared partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('verify-audit')
    .describe('Compare the prepared audit records, identities and chain without writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', verifyAuditShadow),
        error => installationFailure('Could not verify the audit partition copy', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('cutover-audit')
    .describe('Switch to the verified audit partitions and maintain the previous copy')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        if (await db.withPlatform('migrations', auditCutoverComplete)) return { switched: false }
        const report = await db.withPlatform('migrations', verifyAuditShadow)
        if (!report.ready) throw new WfError('partition.audit_shadow_not_ready', 'Verify the completed audit copy before switching')
        await db.withPlatform('migrations', protectAuditShadowChildren)
        return db.withPlatform('migrations', cutoverAudit)
      }, error => installationFailure('Could not switch audit partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('prepare-submissions')
    .describe('Prepare a private partitioned copy of responses and mirror new writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', prepareSubmissionShadow),
        error => installationFailure('Could not prepare response partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('copy-submissions')
    .describe('Copy one bounded batch from active responses to the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to copy, 1–500 (default 100)')
    .option('--all', 'Continue across separate batch transactions until the scan finishes')
    .action(async ({ options }) => {
      const parsed = submissionCopyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100, all } = parsed.data
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        const copy = () => db.withPlatform('migrations', tx => copySubmissionBatch(tx, limit))
        let batch = await copy()
        let copied = batch.copied
        while (all && !batch.complete) {
          batch = await copy()
          copied += batch.copied
        }
        return { copied, complete: batch.complete }
      }, error => installationFailure('Could not copy responses to prepared partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('verify-submissions')
    .describe('Compare the prepared responses, identities and default partition without writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', verifySubmissionShadow),
        error => installationFailure('Could not verify the response partition copy', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('validate-submission-references')
    .describe('Prepare and validate references to the response identity registry')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        const report = await db.withPlatform('migrations', verifySubmissionShadow)
        if (!report.ready) throw new WfError('partition.submission_shadow_not_ready', 'Verify the completed response copy before preparing its references')
        const tables = await db.withPlatform('migrations', readSubmissionReferences)
        for (const table of tables) {
          await db.withPlatform('migrations', tx => prepareSubmissionRegistryReference(tx, table))
          await db.withPlatform('migrations', tx => validateSubmissionRegistryReference(tx, table))
        }
        return { validated: tables.length, ready: true }
      }, error => installationFailure('Could not validate response references', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('cutover-submissions')
    .describe('Switch to the verified response partitions and maintain the previous copy')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        if (await db.withPlatform('migrations', submissionCutoverComplete)) return { switched: false }
        const report = await db.withPlatform('migrations', verifySubmissionShadow)
        if (!report.ready) throw new WfError('partition.submission_shadow_not_ready', 'Verify the completed response copy before switching')
        return switchPreparedSubmissions(db)
      }, error => installationFailure('Could not switch response partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('prepare-webhooks')
    .describe('Prepare a private partitioned copy of webhook deliveries and mirror new writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', prepareWebhookShadow),
        error => installationFailure('Could not prepare webhook delivery partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('copy-webhooks')
    .describe('Copy one bounded batch from active webhook deliveries to the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum records to copy, 1–500 (default 100)')
    .action(async ({ options }) => {
      const parsed = partitionCopyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100 } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => copyWebhookBatch(tx, limit)),
        error => installationFailure('Could not copy webhook deliveries to prepared partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('verify-webhooks')
    .describe('Compare the prepared webhook deliveries, identities and default partition without writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', verifyWebhookShadow),
        error => installationFailure('Could not verify the webhook delivery partition copy', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('validate-webhook-references')
    .describe('Prepare and validate references to the webhook delivery identity registry')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        const report = await db.withPlatform('migrations', verifyWebhookShadow)
        if (!report.ready) throw new WfError('partition.webhook_shadow_not_ready', 'Verify the completed delivery copy before preparing its references')
        for (const reference of webhookRegistryReferences) {
          await db.withPlatform('migrations', tx => prepareWebhookRegistryReference(tx, reference))
          await db.withPlatform('migrations', tx => validateWebhookRegistryReference(tx, reference))
        }
        return { validated: webhookRegistryReferences.length, ready: true }
      }, error => installationFailure('Could not validate webhook delivery references', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('cutover-webhooks')
    .describe('Switch to the verified webhook delivery partitions and maintain the previous copy')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        if (await db.withPlatform('migrations', webhookCutoverComplete)) return { switched: false }
        const report = await db.withPlatform('migrations', verifyWebhookShadow)
        if (!report.ready) throw new WfError('partition.webhook_shadow_not_ready', 'Verify the completed delivery copy before switching')
        return db.withPlatform('migrations', cutoverWebhooks)
      }, error => installationFailure('Could not switch webhook delivery partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('prepare-outbox')
    .describe('Prepare a private partitioned copy of outbox events and mirror new writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', prepareOutboxShadow),
        error => installationFailure('Could not prepare outbox partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('copy-outbox')
    .describe('Copy one bounded batch from the active outbox to the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum events to copy, 1–500 (default 100)')
    .action(async ({ options }) => {
      const parsed = partitionCopyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100 } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => copyOutboxBatch(tx, limit)),
        error => installationFailure('Could not copy outbox events to prepared partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('verify-outbox')
    .describe('Compare the prepared outbox rows, identities and default partition without writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', verifyOutboxShadow),
        error => installationFailure('Could not verify the outbox partition copy', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('cutover-outbox')
    .describe('Switch to the verified outbox partitions and maintain the previous copy')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const file = connectionOptions.parse(options)['database-url-file']
      const result = await withDatabase(driver, file, async pool => {
        const db = platformDatabase(pool)
        if (await db.withPlatform('migrations', outboxCutoverComplete)) return { switched: false }
        const report = await db.withPlatform('migrations', verifyOutboxShadow)
        if (!report.ready) throw new WfError('partition.outbox_shadow_not_ready', 'Verify the completed outbox copy before switching')
        return db.withPlatform('migrations', cutoverOutbox)
      }, error => installationFailure('Could not switch outbox partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('prepare-submission-events')
    .describe('Prepare a private partitioned copy of submission events and mirror new writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'],
        pool => platformDatabase(pool).withPlatform('migrations', prepareSubmissionEventShadow),
        error => installationFailure('Could not prepare submission event partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('copy-submission-events')
    .describe('Copy one bounded batch from the active submission events to the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--limit <count>', 'Maximum events to copy, 1–500 (default 100)')
    .action(async ({ options }) => {
      const parsed = partitionCopyOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and a valid optional batch size are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, limit = 100 } = parsed.data
      const result = await withDatabase(driver, file,
        pool => platformDatabase(pool).withPlatform('migrations', tx => copySubmissionEventBatch(tx, limit)),
        error => installationFailure('Could not copy submission events to prepared partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('verify-submission-events')
    .describe('Compare the prepared submission event rows, identities and default partition without writes')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'],
        pool => platformDatabase(pool).withPlatform('migrations', verifySubmissionEventShadow),
        error => installationFailure('Could not verify the submission event copy', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('validate-submission-event-reference')
    .describe('Install and validate the submission reference on the prepared partitions')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'], async pool => {
        const database = platformDatabase(pool)
        const added = await database.withPlatform('migrations', prepareSubmissionEventReference)
        await database.withPlatform('migrations', validateSubmissionEventReference)
        return { added, validated: true }
      }, error => installationFailure('Could not validate the submission event reference', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  partitions.addCommand('cutover-submission-events')
    .describe('Switch to the verified partitions and maintain the previous copy')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const result = await withDatabase(driver, parsed.data['database-url-file'], async pool => {
        const database = platformDatabase(pool)
        if (await database.withPlatform('migrations', submissionEventCutoverComplete)) return { switched: false }
        const verified = await database.withPlatform('migrations', verifySubmissionEventShadow)
        if (!verified.ready) throw new WfError('partition.event_shadow_not_ready', 'Verify the completed event copy before switching')
        return database.withPlatform('migrations', cutoverSubmissionEvents)
      }, error => installationFailure('Could not switch submission event partitions', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  cli.command('plugins').describe('Inspect the plugin installation inventory')
    .addCommand('list')
    .describe('List persisted plugin installations as JSON')
    .option(connectionFlag, connectionDescription, { required: true })
    .action(async ({ options }) => {
      const parsed = connectionOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file is required', 'INVALID_OPTIONS')
      const records = await withDatabase(driver, parsed.data['database-url-file'], async pool => {
        const inventory = new PluginInstallations(platformDatabase(pool))
        return pluginInstallationsPage.shape.items.parse(await inventory.list(null))
      }, error => installationFailure('Could not read the plugin inventory', error))
      stdout.write(`${JSON.stringify(records)}\n`)
    })
  const tenantDatabase = cli.command('tenant-database').describe('Inspect and prepare a tenant database target')
  tenantDatabase.addCommand('inspect')
    .describe('Verify the configured database connections for a tenant')
    .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
    .option('--tenant <id>', 'Tenant ID', { required: true })
    .action(async ({ options }) => {
      const parsed = tenantDatabaseOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Invalid tenant database options', 'INVALID_OPTIONS')
      try {
        const result = await withTenantDatabaseConfig(driver, parsed.data['config-file'], (primary, config) =>
          inspectTenantDatabaseTarget(primary, parsed.data.tenant, config.databaseTargets, driver))
        stdout.write(`${JSON.stringify(result)}\n`)
      } catch (error) { throw installationFailure('Could not inspect the tenant database', error) }
    })
  tenantDatabase.addCommand('migrate')
    .describe('Apply core and plugin migrations to separate tenant database targets')
    .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
    .option('--target <ref>', 'Migrate only this dedicated database target')
    .option('--directory <path>', 'Installation directory containing wrongform.plugins.lock.json')
    .action(async ({ options }) => {
      const parsed = tenantDatabaseMigrationOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Invalid tenant database migration options', 'INVALID_OPTIONS')
      const { 'config-file': file, target } = parsed.data
      const directory = resolve(parsed.data.directory ?? dirname(resolve(file)))
      try {
        const reports = await withTenantDatabaseConfig(driver, file, async (primary, config) => {
          const references = target === undefined ? Object.keys(config.databaseTargets ?? {}).sort() : [target]
          const results: Record<string, Awaited<ReturnType<typeof migratePluginInstallation>>> = {}
          for (const reference of references) {
            results[reference] = await withDedicatedDatabaseTarget(primary, reference, config.databaseTargets, driver,
              (installationPool, database) => migratePluginInstallation({ directory, plugins: config.plugins,
                corePackages: firstPartyCorePackages(), installationPool, database }))
          }
          return results
        })
        stdout.write(`${JSON.stringify(reports)}\n`)
      } catch (error) { throw installationFailure('Could not migrate the tenant database', error) }
    })

  for (const [command, description, handle] of [
    ['reserve', 'Reserve a prepared dedicated database for one tenant', reserveTenantDatabaseTarget],
    ['preflight', 'Check the destination before moving a tenant to a dedicated database', preflightTenantDatabaseMove],
    ['inventory', 'Compare database table scopes and dependencies for a tenant move',
      (...args: Parameters<typeof reserveTenantDatabaseTarget>) => preflightTenantDatabaseMove(...args, { inventory: true })],
  ] as const) {
    tenantDatabase.addCommand(command)
      .describe(description)
      .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
      .option('--tenant <id>', 'Tenant ID', { required: true })
      .option('--target <ref>', 'Dedicated database target', { required: true })
      .action(async ({ options }) => {
        const parsed = tenantDatabaseTargetOptions.safeParse(options)
        if (!parsed.success) throw new CLIError('Invalid tenant database target options', 'INVALID_OPTIONS')
        const { 'config-file': file, tenant, target } = parsed.data
        try {
          const result = await withTenantDatabaseConfig(driver, file, (primary, config) =>
            handle(primary, tenant, target, config.databaseTargets, driver))
          stdout.write(`${JSON.stringify(result)}\n`)
        } catch (error) { throw installationFailure(`Tenant database ${command} failed`, error) }
      })
  }

  const tenantCopyStages = [
    ['copy-plugin-storage', 'Copy one tenant’s plugin storage during an offline maintenance window', copyTenantPluginStorage],
    ['copy-forms', 'Copy one tenant’s form content during an offline maintenance window', copyTenantForms],
    ['copy-responses', 'Copy one tenant’s responses during an offline maintenance window', copyTenantResponses],
    ['copy-workflows', 'Copy one tenant’s workflows during an offline maintenance window', copyTenantWorkflows],
    ['copy-events', 'Copy one tenant’s event state during an offline maintenance window', copyTenantEvents],
    ['copy-webhooks', 'Copy one tenant’s webhook state during an offline maintenance window', copyTenantWebhooks],
    ['copy-datasets', 'Copy one tenant’s datasets during an offline maintenance window', copyTenantDatasets],
    ['copy-scripts', 'Copy one tenant’s script versions during an offline maintenance window', copyTenantScripts],
    ['copy-collaboration', 'Copy one tenant’s comments, saved views and templates during an offline maintenance window', copyTenantCollaboration],
    ['copy-retention', 'Copy one tenant’s retention history during an offline maintenance window', copyTenantRetention],
    ['copy-files', 'Copy one tenant’s file metadata during an offline maintenance window', copyTenantFiles],
    ['copy-archives', 'Copy one tenant’s document, export and privacy records during an offline maintenance window', copyTenantArchives],
    ['copy-digitization', 'Copy one tenant’s digitization jobs and page references during an offline maintenance window', copyTenantDigitization],
    ['copy-recipient-state', 'Copy one tenant’s threads, notifications and digests during an offline maintenance window', copyTenantRecipientState],
    ['copy-idempotency', 'Copy one tenant’s content retry records during an offline maintenance window', copyTenantCreationRequests],
  ] as const

  async function copyAllTenantData(...args: Parameters<typeof verifyTenantDatabaseCopy>) {
    let stage = 'preflight'
    try {
      await preflightTenantDatabaseMove(...args, { inventory: true })
      const stages: Record<string, { readonly tables: Record<string, number> } | { readonly plugins: Record<string, number> }> = {}
      for (const [command, , handle] of tenantCopyStages) {
        stage = command
        const result = await handle(...args)
        stages[command] = 'tables' in result ? { tables: result.tables } : { plugins: result.plugins }
      }
      stage = 'verify-copy'
      const { tenantId, reference, tables } = await verifyTenantDatabaseCopy(...args)
      return { tenantId, reference, stages, verification: tables }
    } catch (error) {
      const report = error instanceof WfError ? error : undefined
      throw new WfError(report?.code ?? 'db.tenant_move_copy_failed', 'The offline tenant database copy failed',
        { ...report?.details, stage }, error)
    }
  }

  for (const [command, description, handle] of [
    ...tenantCopyStages,
    ['activate', 'Activate a verified dedicated database during an offline maintenance window', activateTenantDatabaseTarget],
    ['verify-copy', 'Verify all of one tenant’s copied records during an offline maintenance window', verifyTenantDatabaseCopy],
    ['copy-all', 'Copy and verify a tenant database during an offline maintenance window', copyAllTenantData],
  ] as const) {
    tenantDatabase.addCommand(command)
      .describe(description)
      .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
      .option('--tenant <id>', 'Tenant ID', { required: true })
      .option('--target <ref>', 'Dedicated database target', { required: true })
      .option('--offline', ['activate', 'copy-all', 'verify-copy'].includes(command)
        ? 'Confirm source and target writers are stopped' : 'Confirm all source writers are stopped')
      .action(async ({ options }) => {
        const parsed = tenantDatabaseCopyOptions.safeParse(options)
        if (!parsed.success) throw new CLIError('A configuration file, tenant ID, target and --offline are required', 'INVALID_OPTIONS')
        const { 'config-file': file, tenant, target } = parsed.data
        try {
          const result = await withTenantDatabaseConfig<Awaited<ReturnType<typeof handle>>>(driver, file, (primary, config) =>
            handle(primary, tenant, target, config.databaseTargets, driver))
          stdout.write(`${JSON.stringify(result)}\n`)
        } catch (error) {
          const table = error instanceof WfError ? error.details?.table : undefined
          const relation = typeof table === 'string' ? ` at ${JSON.stringify(table)}` : ''
          const stage = error instanceof WfError ? error.details?.stage : undefined
          const step = typeof stage === 'string' ? ` during ${stage}` : ''
          throw installationFailure(`Tenant database ${command} failed${step}${relation}`, error)
        }
      })
  }

  const encryption = cli.command('encryption').describe('Manage response encryption and keys')
  encryption.addCommand('rotate')
    .describe('Activate a new response data key for one organization')
    .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
    .option('--tenant <id>', 'Tenant ID', { required: true })
    .option('--current-version <version>', 'Expected active response data key version', { required: true })
    .action(async ({ options }) => {
      const parsed = responseRotationOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A configuration file, tenant ID and current key version are required', 'INVALID_OPTIONS')
      const { 'config-file': file, tenant, 'current-version': version } = parsed.data
      try {
        const rotated = await withResponseEncryptionConfig(driver, file, (database, masterKey) =>
          rotateResponseKey(database, masterKey, tenant, version))
        stdout.write(JSON.stringify(rotated) + '\n')
      } catch (error) {
        throw installationFailure('Could not rotate the response data key', error)
      }
    })
  encryption.addCommand('replace-master-key')
    .describe('Replace the installation master key during an offline maintenance window')
    .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
    .option('--new-key-file <path>', 'File containing the new Base64 master key', { required: true })
    .option('--offline', 'Confirm every API and worker process is stopped')
    .action(async ({ options }) => {
      const parsed = masterKeyReplacementOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A configuration file, a new key file and --offline are required', 'INVALID_OPTIONS')
      const { 'config-file': file, 'new-key-file': keyFile } = parsed.data
      const replacement = await readMasterKey(keyFile)
      try {
        const result = await withTenantDatabaseConfig(driver, file, (primary, config) =>
          replaceMasterKey(primary, Buffer.from(config.masterKey, 'base64'), replacement,
            new Map(Object.keys(config.databaseTargets ?? {}).sort().map(reference => [reference, run =>
              withDedicatedDatabaseTarget(primary, reference, config.databaseTargets, driver, (_installation, database) => run(database))]))))
        stdout.write(JSON.stringify(result) + '\n')
      } catch (error) {
        throw installationFailure('Could not replace the installation master key', error)
      } finally { replacement.fill(0) }
    })
  encryption.addCommand('inspect')
    .describe('Count responses that still store protected values in plaintext')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--tenant <id>', 'Tenant ID', { required: true })
    .option('--limit <count>', 'Maximum responses to inspect, 1–200 (default 100)')
    .option('--after <id>', 'Resume after the response ID returned as next')
    .action(async ({ options }) => {
      const parsed = encryptionInspectOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file, valid tenant and batch limit from 1 to 200 are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, tenant, limit = 100, after } = parsed.data
      const result = await withDatabase(driver, file, pool => platformDatabase(pool).withPlatform('tenancy', sql =>
        inspectResponseProtectionBatch(sql, tenant, limit, after)), error => installationFailure('Could not inspect response encryption', error))
      stdout.write(JSON.stringify(result) + '\n')
    })
  encryption.addCommand('seal-legacy')
    .describe('Encrypt a bounded batch of legacy sensitive responses in one organization')
    .option('--config-file <path>', 'Configuration file used by the running installation', { required: true })
    .option('--tenant <id>', 'Tenant ID', { required: true })
    .option('--limit <count>', 'Maximum responses to inspect, 1–200 (default 100)')
    .option('--after <id>', 'Resume after the response ID returned as next')
    .action(async ({ options }) => {
      const parsed = legacySealOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('Use a valid tenant ID, a batch limit from 1 to 200, and an optional response cursor.', 'INVALID_OPTIONS')
      const { 'config-file': file, tenant, limit = 100, after } = parsed.data
      try {
        const result = await withResponseEncryptionConfig(driver, file, (database, masterKey) => {
          const keys = new TenantResponseKeyStore(masterKey.responses)
          const protection = createProtectedResponseValues(keys, createPrivacySubjectHash(masterKey))
          return sealLegacyResponseBatch(database, protection, createProtectedReceiptContact(masterKey), tenant, limit, after)
        })
        stdout.write(JSON.stringify(result) + '\n')
      } catch (error) {
        throw installationFailure('Could not seal legacy sensitive responses', error)
      }
    })
  const backup = cli.command('backup').describe('Create, restore or verify an installation backup')
  backup.addCommand('create')
    .describe('Write a PostgreSQL archive and storage inventory to a new directory')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--output <directory>', 'New private backup directory', { required: true })
    .action(async ({ options }) => {
      const parsed = backupCreateOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and new backup directory are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, output } = parsed.data
      const result = await withDatabase(driver, file, (pool, url) => createBackup(pool, url, output),
        error => installationFailure('Could not create an installation backup', error), normalizeBackupConnection)
      stdout.write(JSON.stringify(result) + '\n')
    })
  backup.addCommand('restore')
    .describe('Load a trusted installation backup into an empty PostgreSQL database')
    .option(connectionFlag, 'File containing the empty target database URL', { required: true })
    .option('--input <directory>', 'Trusted backup directory with its manifest and PostgreSQL archive', { required: true })
    .action(async ({ options }) => {
      const parsed = backupRestoreOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A target database URL file and backup directory are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, input } = parsed.data
      const result = await withDatabase(driver, file, (pool, url) => restoreBackup(pool, url, input),
        error => installationFailure('Could not restore the installation backup', error), normalizeBackupConnection)
      stdout.write(JSON.stringify(result) + '\n')
    })
  backup.addCommand('verify')
    .describe('Rehearse the restore and verify database counts, migrations and audit chains')
    .option(connectionFlag, 'File containing the PostgreSQL maintenance connection URL', { required: true })
    .option('--input <directory>', 'Trusted backup directory with its manifest and PostgreSQL archive', { required: true })
    .action(async ({ options }) => {
      const parsed = backupRestoreOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A maintenance database URL file and backup directory are required', 'INVALID_OPTIONS')
      const { 'database-url-file': file, input } = parsed.data
      const result = await withDatabase(driver, file, (pool, url) => verifyBackup(pool, driver, url, input),
        error => installationFailure('Could not verify the installation backup', error), normalizeBackupConnection)
      stdout.write(JSON.stringify(result) + '\n')
    })
  const audit = cli.command('audit').describe('Export or verify an audit chain')
  audit.addCommand('export')
    .describe('Write the chosen audit chain as JSON Lines')
    .option(connectionFlag, connectionDescription, { required: true })
    .option('--tenant <id>', 'Tenant ID or platform', { required: true })
    .action(async ({ options }) => {
      const parsed = auditExportOptions.safeParse(options)
      if (!parsed.success) throw new CLIError('A database URL file and tenant ID are required', 'INVALID_OPTIONS')
      const { 'database-url-file': path, tenant } = parsed.data
      await withDatabase(driver, path, pool => platformDatabase(pool).withPlatform('tenancy', sql =>
        exportAuditProof(sql, tenant === 'platform' ? null : tenant, chunk => new Promise((resolve, reject) => {
          stdout.write(chunk, 'utf8', error => error ? reject(error) : resolve())
        }))), error => error instanceof WfError ? new CLIError(error.message, error.code)
        : installationFailure('Could not export the audit chain', error))
    })
  audit.addCommand('verify')
    .describe('Verify an audit proof file offline')
    .argument('<file>', 'Audit proof JSON Lines file')
    .option('--expected-head <sha256>', 'Known audit chain head')
    .action(async ({ args, options }) => {
      const path = v.string().min(1).safeParse(args.file)
      const parsed = auditVerifyOptions.safeParse(options)
      if (!path.success || !parsed.success) throw new CLIError('A proof file and a valid optional SHA-256 head are required', 'INVALID_OPTIONS')
      const input = createReadStream(path.data, { encoding: 'utf8' })
      const lines = createInterface({ input, crlfDelay: Infinity })
      try {
        const verified = await verifyAuditProof(lines, parsed.data['expected-head'])
        stdout.write(JSON.stringify(verified) + '\n')
      } catch (error) {
        throw error instanceof WfError ? new CLIError(error.message, error.code) : new CLIError('Could not read the audit proof file', 'AUDIT_FILE')
      } finally {
        lines.close()
        input.destroy()
      }
    })
  await cli.runAsync(args.includes('--help') || args.includes('-h') ? [] : args)
}
