import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadWrongformConfig } from './load.js'

const config = {
  publicUrl: 'https://forms.example.test', masterKey: Buffer.alloc(32).toString('base64'),
  database: { url: 'postgres://application@localhost/wrongform', poolSize: 4 },
  storage: { default: 'local' }, security: { sessionTtlHours: 7 },
}
const minimumEnv = {
  WRONGFORM_PUBLIC_URL: config.publicUrl, WRONGFORM_MASTER_KEY: config.masterKey,
  WRONGFORM_DATABASE_URL: config.database.url, WRONGFORM_STORAGE_DEFAULT: config.storage.default,
}

let directory: string
test('requires both HTTPS listener files and absolute paths', async () => {
  const certificateFile = join(directory, 'server.crt')
  const keyFile = join(directory, 'server.key')
  const env = { ...minimumEnv, WRONGFORM_HTTP_TLS_CERTIFICATE_FILE: certificateFile }
  await expect(loadWrongformConfig({ directory, env })).rejects.toMatchObject({ code: 'validation.wrongform_config' })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_HTTP_TLS_KEY_FILE: 'server.key' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config' })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_HTTP_TLS_KEY_FILE: keyFile } }))
    .resolves.toMatchObject({ httpTls: { certificateFile, keyFile } })
})

test('loads the configured renderer token from a private file', async () => {
  const path = join(directory, 'renderer-token')
  const token = 'synthetic-only-renderer-config-token'
  await writeFile(path, token + '\n', { mode: 0o600 })
  const env = { ...minimumEnv, WRONGFORM_PDF_RENDERER_ORIGIN: 'http://renderer:3000', WRONGFORM_PDF_RENDERER_TOKEN_FILE: path }
  await expect(loadWrongformConfig({ directory, env })).resolves.toMatchObject({
    pdfRenderer: { origin: 'http://renderer:3000', token },
  })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_PDF_RENDERER_TOKEN_FILE: 'relative/path' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config_env' })
})

test('enables queued PDF rendering without configuring a renderer connection', async () => {
  const env = { ...minimumEnv, WRONGFORM_MODE: 'api', WRONGFORM_PDF_WORKER_RENDERING: 'true' }
  const config = await loadWrongformConfig({ directory, env })
  expect(config).toMatchObject({ mode: 'api', pdfWorkerRendering: true })
  expect(config).not.toHaveProperty('pdfRenderer')
  await expect(loadWrongformConfig({ directory, env: minimumEnv })).resolves.not.toHaveProperty('pdfWorkerRendering')
})

test('loads a private CA path for the approved HTTPS renderer', async () => {
  const caFile = join(directory, 'renderer-ca.pem')
  const token = 'synthetic-only-renderer-config-token'
  const env = {
    ...minimumEnv, WRONGFORM_PDF_RENDERER_ORIGIN: 'https://renderer:3000',
    WRONGFORM_PDF_RENDERER_TOKEN: token, WRONGFORM_PDF_RENDERER_CA_FILE: caFile,
  }
  await expect(loadWrongformConfig({ directory, env })).resolves.toMatchObject({
    pdfRenderer: { origin: 'https://renderer:3000', token, caFile },
  })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_PDF_RENDERER_ORIGIN: 'http://renderer:3000' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config' })
})

test('requires a private Ollama pin and an explicit cloud-disabled setting when configured', async () => {
  const env = {
    ...minimumEnv, WRONGFORM_OLLAMA_ORIGIN: 'https://ollama.example.test', WRONGFORM_OLLAMA_ADDRESS: '10.40.0.5',
    WRONGFORM_OLLAMA_CLOUD_DISABLED: 'true',
  }
  await expect(loadWrongformConfig({ directory, env })).resolves.toMatchObject({
    ollama: { origin: 'https://ollama.example.test', address: '10.40.0.5', cloudDisabled: true },
  })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_OLLAMA_CLOUD_DISABLED: 'false' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config' })
  await expect(loadWrongformConfig({ directory, env: minimumEnv })).resolves.not.toHaveProperty('ollama')
})

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'wrongform-source '))
  await writeFile(join(directory, 'package.json'), '{"type":"module"}')
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

test('loads a typed default file and overrides individual fields from the environment', async () => {
  await writeFile(join(directory, 'wrongform.config.ts'), `const file: object = ${JSON.stringify(config)}; export default file;`)
  const result = await loadWrongformConfig({ directory, env: {
    WRONGFORM_DATABASE_POOL_SIZE: '12', WRONGFORM_DATABASE_PLATFORM_URL: 'postgres://platform@localhost/wrongform',
    WRONGFORM_DATABASE_READ_URL: 'postgres://wrongform_app@standby/wrongform',
    WRONGFORM_SECURITY_MFA_REQUIRED_FOR_PLATFORM_ADMINS: 'false', WRONGFORM_SECURITY_TRUSTED_PROXIES: '["192.0.2.1"]',
    WRONGFORM_SECURITY_TENANT_SMTP_RELAYS: '["smtps://relay.example.test"]',
    WRONGFORM_MODE: 'worker', WRONGFORM_PLUGINS: '[]', WRONGFORM_UNRELATED: 'ignored',
  } })
  expect(result).toEqual({ ...config, mode: 'worker', plugins: [],
    database: { ...config.database, poolSize: 12, platformUrl: 'postgres://platform@localhost/wrongform',
      readUrl: 'postgres://wrongform_app@standby/wrongform' },
    security: { sessionTtlHours: 7, mfaRequiredForPlatformAdmins: false, trustedProxies: ['192.0.2.1'], tenantSmtpRelays: ['smtps://relay.example.test'] },
  })
})

test('supports an environment-only installation', async () => {
  expect(await loadWrongformConfig({ directory, env: { ...minimumEnv,
    WRONGFORM_SMTP_URL: 'smtp://example.test', WRONGFORM_SMTP_FROM: 'root@example.test',
    WRONGFORM_TELEMETRY_OTLP_ENDPOINT: 'https://telemetry.example.test',
    WRONGFORM_DOMAIN_TLS_PORT: '3001',
  } })).toEqual({ ...config, database: { ...config.database, poolSize: 10 }, mode: 'all', plugins: [],
    security: { sessionTtlHours: 12, mfaRequiredForPlatformAdmins: true, trustedProxies: [], tenantSmtpRelays: [] },
    smtp: { url: 'smtp://example.test', from: 'root@example.test' }, telemetry: { otlpEndpoint: 'https://telemetry.example.test' }, domainTls: { host: '127.0.0.1', port: 3001 },
  })
})

test('loads the installation confirmation redirect origins from the environment', async () => {
  const env = { ...minimumEnv, WRONGFORM_SECURITY_CONFIRMATION_REDIRECT_ORIGINS: '["https://receipts.example.test"]' }
  await expect(loadWrongformConfig({ directory, env })).resolves.toMatchObject({
    security: { confirmationRedirectOrigins: ['https://receipts.example.test'] },
  })
})

test('validates dedicated database connections by reference and keeps them separate from the primary pool', async () => {
  const dedicated = {
    installationUrl: 'postgres://installer@db.example.test/isolated',
    url: 'postgres://wrongform_app@db.example.test/isolated',
    platformUrl: 'postgres://wrongform_platform@db.example.test/isolated',
  }
  const env = { ...minimumEnv, WRONGFORM_DATABASE_TARGETS: JSON.stringify({ 'tenant-a': dedicated }) }
  await expect(loadWrongformConfig({ directory, env })).resolves.toMatchObject({
    database: { ...config.database, poolSize: 10 }, databaseTargets: { 'tenant-a': { ...dedicated, poolSize: 10 } },
  })
  await expect(loadWrongformConfig({ directory, env: { ...env, WRONGFORM_DATABASE_TARGETS: JSON.stringify({ 'Tenant-A': dedicated }) } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config' })
  await expect(loadWrongformConfig({ directory, env: { ...env,
    WRONGFORM_DATABASE_TARGETS: JSON.stringify({ 'tenant-a': { ...dedicated, url: 'https://db.example.test/isolated' } }) } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config' })
})

test('replaces the full SMS selection when an environment switches providers', async () => {
  const file = join(directory, 'configuration.json')
  const previous = { channel: 'notify-sms-twilio/sms', config: { apiKeySecret: 'fixture-key', from: '+15005550006' } }
  const next = { channel: 'notify-sms-netgsm/sms', config: { username: 'fixture-user', password: 'fixture-secret', sender: 'WRONGFORM' } }
  await writeFile(file, JSON.stringify({ ...config, sms: previous }))
  expect((await loadWrongformConfig({ directory, file, env: {} })).sms).toEqual(previous)
  expect((await loadWrongformConfig({ directory, file, env: { WRONGFORM_SMS: JSON.stringify(next) } })).sms).toEqual(next)
  await expect(loadWrongformConfig({ directory, file, env: { WRONGFORM_SMS: '{}' } })).rejects.toMatchObject({
    code: 'validation.wrongform_config', details: { paths: expect.arrayContaining([['sms', 'channel']]) },
  })
})

test('replaces the full map selection from the environment', async () => {
  const file = join(directory, 'configuration.json')
  const next = { provider: 'map-osm/osm', config: { tileUrl: 'https://tiles.example.test/{z}/{x}/{y}.png' } }
  await writeFile(file, JSON.stringify({ ...config, maps: { provider: 'map-fixture/main', config: { apiKey: 'fixture-key' } } }))
  expect((await loadWrongformConfig({ directory, file, env: { WRONGFORM_MAPS: JSON.stringify(next) } })).maps).toEqual(next)
  await expect(loadWrongformConfig({ directory, file, env: { WRONGFORM_MAPS: '{"provider":"map-osm","config":{}}' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config', details: { paths: expect.arrayContaining([['maps', 'provider']]) } })
})

test('requires a boolean opt-in for draft history retention', async () => {
  expect((await loadWrongformConfig({ directory, env: minimumEnv })).maintenance).toBeUndefined()
  const enable = { ...minimumEnv, WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }
  await expect(loadWrongformConfig({ directory, env: enable }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: true } })
  await expect(loadWrongformConfig({ directory, env: { ...enable, WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'invalid' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config_env' })
})

test('enables respondent record pruning independently of draft history', async () => {
  const read = (env: NodeJS.ProcessEnv) => loadWrongformConfig({ directory, env: { ...minimumEnv, ...env } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: true, pruneRespondentRecords: false } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_RESPONDENT_RECORDS: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: false, pruneRespondentRecords: true } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_ORPHAN_UPLOADS: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneDraftHistory: false, pruneRespondentRecords: false, pruneOrphanUploads: true } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_DRAFT_HISTORY: 'true' }))
    .resolves.toMatchObject({ maintenance: { pruneOrphanUploads: false } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_EXPIRED_EXPORTS: '1' }))
    .resolves.toMatchObject({ maintenance: { pruneExpiredExports: true } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_EXPIRED_EXPORTS: '0' }))
    .resolves.toMatchObject({ maintenance: { pruneExpiredExports: false } })
  await expect(read({ WRONGFORM_MAINTENANCE_PRUNE_RESPONDENT_RECORDS: 'invalid' }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config_env' })
})

test('loads an optional positive installation response retention limit', async () => {
  const read = (days: string) => loadWrongformConfig({ directory,
    env: { ...minimumEnv, WRONGFORM_MAINTENANCE_RESPONSE_RETENTION_MAX_DAYS: days } })
  await expect(read('365')).resolves.toMatchObject({ maintenance: { responseRetentionMaxDays: 365 } })
  await expect(read('0')).rejects.toMatchObject({ code: 'validation.wrongform_config' })
})

test('selects only the explicit file and continues accepting extensionless JSON', async () => {
  await writeFile(join(directory, 'wrongform.config.ts'), 'throw new Error("Do not load the default");')
  const file = join(directory, 'distribution')
  await writeFile(file, JSON.stringify(config))
  expect(await loadWrongformConfig({ directory, file, env: {} })).toMatchObject(config)
  const typed = join(directory, 'selected.mts')
  await writeFile(typed, `export default ${JSON.stringify(config)};`)
  expect(await loadWrongformConfig({ directory, file: typed, env: {} })).toMatchObject(config)
})

test('rejects broken files even if the environment can provide a complete configuration', async () => {
  await expect(loadWrongformConfig({ directory, file: join(directory, 'missing.mts'), env: minimumEnv }))
    .rejects.toMatchObject({ code: 'validation.server_config_file' })
  const file = join(directory, 'wrongform.config.ts')
  await writeFile(file, 'throw new Error("private config content");')
  await expect(loadWrongformConfig({ directory, env: minimumEnv })).rejects.toMatchObject({
    code: 'validation.server_config_file', cause: undefined,
  })
  const scalar = join(directory, 'scalar.json')
  await writeFile(scalar, '[]')
  await expect(loadWrongformConfig({ directory, file: scalar, env: minimumEnv })).rejects.toMatchObject({
    code: 'validation.wrongform_config', details: { paths: [[]] },
  })
})

test('reports environment keys and schema paths without putting raw environment values in errors', async () => {
  for (const value of ['private pool token', '']) {
    await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_DATABASE_POOL_SIZE: value } }))
      .rejects.toMatchObject({ code: value === '' ? 'validation.wrongform_config' : 'validation.wrongform_config_env' })
  }
  for (const value of ['private JSON token', '']) {
    await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_PLUGINS: value } }))
      .rejects.toMatchObject({ code: 'validation.wrongform_config_env', message: 'Invalid WrongForm environment configuration',
        details: { variables: ['WRONGFORM_PLUGINS'] }, cause: undefined })
  }
  await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_MASTER_KEY: 'private master key' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config', message: 'Invalid WrongForm configuration',
      details: { paths: expect.arrayContaining([['masterKey']]) }, cause: undefined })
})

test('merges cloud storage configuration independently of the local store', async () => {
  await writeFile(join(directory, 'wrongform.config.ts'), `export default ${JSON.stringify({
    ...config, storage: { default: 'local', localRoot: '/private/files', s3: { bucket: 'fixtures', region: 'us-east-1' } },
  })};`)
  const result = await loadWrongformConfig({ directory, env: {
    WRONGFORM_STORAGE_DEFAULT: 'azure',
    WRONGFORM_STORAGE_S3_ENDPOINT: 'https://storage.example.test',
    WRONGFORM_STORAGE_S3_FORCE_PATH_STYLE: 'true',
    WRONGFORM_STORAGE_AZURE_CONTAINER: 'fixture-media',
    WRONGFORM_STORAGE_AZURE_CONNECTION_STRING: 'fixture-connection',
  } })
  expect(result.storage).toEqual({
    default: 'azure', localRoot: '/private/files',
    s3: { bucket: 'fixtures', region: 'us-east-1', endpoint: 'https://storage.example.test', forcePathStyle: true },
    azure: { container: 'fixture-media', connectionString: 'fixture-connection' },
  })
})

test('reports the cloud config path without echoing connection secrets', async () => {
  const credential = 'fixture-sensitive'
  const reading = loadWrongformConfig({ directory, env: { ...minimumEnv,
    WRONGFORM_STORAGE_S3_BUCKET: 'fixtures', WRONGFORM_STORAGE_S3_REGION: 'us-east-1',
    WRONGFORM_STORAGE_S3_ENDPOINT: `https://user:${credential}@storage.example.test`,
  } })
  await expect(reading).rejects.toMatchObject({
    code: 'validation.wrongform_config', details: { paths: [['storage', 's3', 'endpoint']] },
  })
  await reading.catch((error: unknown) => expect(JSON.stringify(error)).not.toContain(credential))
})

test('enables ClamAV only when the installation configures its host', async () => {
  expect((await loadWrongformConfig({ directory, env: minimumEnv })).antivirus).toBeUndefined()
  await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_ANTIVIRUS_HOST: 'clamav' } }))
    .resolves.toMatchObject({ antivirus: { host: 'clamav', port: 3310 } })
  await expect(loadWrongformConfig({ directory, env: {
    ...minimumEnv, WRONGFORM_ANTIVIRUS_HOST: '127.0.0.1', WRONGFORM_ANTIVIRUS_PORT: '3333',
  } })).resolves.toMatchObject({ antivirus: { host: '127.0.0.1', port: 3333 } })
  await expect(loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_ANTIVIRUS_PORT: '1' } }))
    .rejects.toMatchObject({ code: 'validation.wrongform_config', details: { paths: [['antivirus', 'host']] } })
})

test('can clear file-based private webhook targets from the worker environment', async () => {
  const file = join(directory, 'configuration.json')
  const targets = [{ origin: 'https://receiver.example.test:9443', ips: ['10.0.0.8'] }]
  await writeFile(file, JSON.stringify({ ...config, security: { ...config.security, webhookPrivateTargets: targets } }))
  expect((await loadWrongformConfig({ directory, file, env: {} })).security.webhookPrivateTargets).toEqual(targets)
  expect((await loadWrongformConfig({ directory, file, env: {
    WRONGFORM_SECURITY_WEBHOOK_PRIVATE_TARGETS: '[]',
  } })).security.webhookPrivateTargets).toEqual([])
})

test('reads the allowed webhook ports from the environment and rejects invalid lists', async () => {
  const load = (ports: string) => loadWrongformConfig({ directory, env: { ...minimumEnv, WRONGFORM_SECURITY_WEBHOOK_PORTS: ports } })
  expect((await load('[443,8443]')).security.webhookPorts).toEqual([443, 8443])
  for (const ports of ['[]', '[0]', '[65536]', '[443,443]', '["443"]', '443']) await expect(load(ports)).rejects.toThrow()
})
