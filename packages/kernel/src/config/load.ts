import { readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { env as processEnv } from 'node:process'
import { detectFormat, jsonParser, loadTypeScriptSource, mergeConfigs, set } from '@oxog/config'
import { createEnv } from '@oxog/envguard'
import type { EnvSchema } from '@oxog/envguard'
import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import { parseWrongformConfig } from './schema.js'
import type { WrongformConfig } from './schema.js'

const prefix = 'WRONGFORM_'
const environmentFields = Object.entries({
  PUBLIC_URL: ['publicUrl', 'string'],
  HTTP_TLS_CERTIFICATE_FILE: ['httpTls.certificateFile', 'string'],
  HTTP_TLS_KEY_FILE: ['httpTls.keyFile', 'string'],
  DOMAIN_TLS_HOST: ['domainTls.host', 'string'],
  DOMAIN_TLS_PORT: ['domainTls.port', 'integer'],
  MASTER_KEY: ['masterKey', 'string'],
  MODE: ['mode', 'string'],
  DATABASE_URL: ['database.url', 'string'],
  DATABASE_PLATFORM_URL: ['database.platformUrl', 'string'],
  DATABASE_READ_URL: ['database.readUrl', 'string'],
  DATABASE_POOL_SIZE: ['database.poolSize', 'integer'],
  DATABASE_TARGETS: ['databaseTargets', 'json'],
  PLUGINS: ['plugins', 'json'],
  STORAGE_DEFAULT: ['storage.default', 'string'],
  STORAGE_LOCAL_ROOT: ['storage.localRoot', 'string'],
  STORAGE_S3_BUCKET: ['storage.s3.bucket', 'string'],
  STORAGE_S3_REGION: ['storage.s3.region', 'string'],
  STORAGE_S3_ENDPOINT: ['storage.s3.endpoint', 'string'],
  STORAGE_S3_FORCE_PATH_STYLE: ['storage.s3.forcePathStyle', 'boolean'],
  STORAGE_AZURE_CONTAINER: ['storage.azure.container', 'string'],
  STORAGE_AZURE_CONNECTION_STRING: ['storage.azure.connectionString', 'string'],
  ANTIVIRUS_HOST: ['antivirus.host', 'string'],
  ANTIVIRUS_PORT: ['antivirus.port', 'integer'],
  PDF_RENDERER_ORIGIN: ['pdfRenderer.origin', 'string'],
  PDF_RENDERER_TOKEN: ['pdfRenderer.token', 'string'],
  PDF_RENDERER_CA_FILE: ['pdfRenderer.caFile', 'string'],
  PDF_WORKER_RENDERING: ['pdfWorkerRendering', 'boolean'],
  OLLAMA_ORIGIN: ['ollama.origin', 'string'],
  OLLAMA_ADDRESS: ['ollama.address', 'string'],
  OLLAMA_CLOUD_DISABLED: ['ollama.cloudDisabled', 'boolean'],
  SMTP_URL: ['smtp.url', 'string'],
  SMTP_FROM: ['smtp.from', 'string'],
  SMS: ['sms', 'json'],
  MAPS: ['maps', 'json'],
  GOOGLE_SHEETS_CLIENT_ID: ['googleSheets.clientId', 'string'],
  GOOGLE_SHEETS_CLIENT_SECRET: ['googleSheets.clientSecret', 'string'],
  SECURITY_SESSION_TTL_HOURS: ['security.sessionTtlHours', 'integer'],
  SECURITY_MFA_REQUIRED_FOR_PLATFORM_ADMINS: ['security.mfaRequiredForPlatformAdmins', 'boolean'],
  SECURITY_TRUSTED_PROXIES: ['security.trustedProxies', 'json'],
  SECURITY_WEBHOOK_PRIVATE_TARGETS: ['security.webhookPrivateTargets', 'json'],
  SECURITY_WEBHOOK_PORTS: ['security.webhookPorts', 'json'],
  SECURITY_TENANT_SMTP_RELAYS: ['security.tenantSmtpRelays', 'json'],
  SECURITY_CONFIRMATION_REDIRECT_ORIGINS: ['security.confirmationRedirectOrigins', 'json'],
  MAINTENANCE_PRUNE_DRAFT_HISTORY: ['maintenance.pruneDraftHistory', 'boolean'],
  MAINTENANCE_PRUNE_RESPONDENT_RECORDS: ['maintenance.pruneRespondentRecords', 'boolean'],
  MAINTENANCE_PRUNE_EXPIRED_EXPORTS: ['maintenance.pruneExpiredExports', 'boolean'],
  MAINTENANCE_PRUNE_ORPHAN_UPLOADS: ['maintenance.pruneOrphanUploads', 'boolean'],
  MAINTENANCE_RESPONSE_RETENTION_MAX_DAYS: ['maintenance.responseRetentionMaxDays', 'integer'],
  TELEMETRY_OTLP_ENDPOINT: ['telemetry.otlpEndpoint', 'string'],
} as const)

const environmentSchema = Object.fromEntries(environmentFields.map(([name, [, type]]) => [name, { type, sensitive: true }])) satisfies EnvSchema
const configObject = v.record(v.unknown())

function environmentError(keys: readonly string[]): WfError {
  return new WfError('validation.wrongform_config_env', 'Invalid WrongForm environment configuration', {
    variables: keys.map(key => prefix + key),
  })
}

function readEnvironment(source: Readonly<Record<string, string | undefined>>): Record<string, unknown> {
  const values = createEnv(environmentSchema, {
    source,
    prefix,
    onError: errors => { throw environmentError(errors.map(error => error.key)) },
  })
  const config: Record<string, unknown> = {}
  for (const [name, [path]] of environmentFields) {
    if (source[prefix + name] === undefined) continue
    const value = values[name]
    if (value === undefined) throw environmentError([name])
    set(config, path, value)
  }
  return config
}

async function readConfigFile(path: string, optional: boolean): Promise<Record<string, unknown>> {
  let input: unknown
  try {
    input = detectFormat(path) === 'typescript'
      ? await loadTypeScriptSource(path)
      : jsonParser.parse(await readFile(path, 'utf8'), path)
  } catch (error) {
    if (optional && typeof error === 'object' && error !== null && 'code' in error && error.code === 'CONFIG_NOT_FOUND') return {}
    throw new WfError('validation.server_config_file', 'The deployment configuration could not be read')
  }
  const parsed = configObject.safeParse(input)
  if (!parsed.success) throw new WfError('validation.wrongform_config', 'Invalid WrongForm configuration', { paths: [[]] })
  return parsed.data
}

export interface ConfigSources {
  readonly directory: string
  readonly file?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}

export async function loadWrongformConfig({ directory, file, env = processEnv }: ConfigSources): Promise<WrongformConfig> {
  const path = file === undefined ? join(resolve(directory), 'wrongform.config.ts') : resolve(file)
  const fromFile = await readConfigFile(path, file === undefined)
  const environment = readEnvironment(env)
  const rendererTokenPath = env.WRONGFORM_PDF_RENDERER_TOKEN_FILE
  if (rendererTokenPath !== undefined) {
    if (!isAbsolute(rendererTokenPath)) throw environmentError(['PDF_RENDERER_TOKEN_FILE'])
    let token: string
    try { token = (await readFile(rendererTokenPath, 'utf8')).trim() }
    catch { throw environmentError(['PDF_RENDERER_TOKEN_FILE']) }
    set(environment, 'pdfRenderer.token', token)
  }
  const merged = mergeConfigs([fromFile, environment])
  return parseWrongformConfig({ ...merged, ...(Object.hasOwn(environment, 'sms') && { sms: environment.sms }),
    ...(Object.hasOwn(environment, 'maps') && { maps: environment.maps }) })
}
