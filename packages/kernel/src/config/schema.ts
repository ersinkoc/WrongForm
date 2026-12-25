import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { v } from '@oxog/vld'
import { databasePoolSchema } from '../db/pools.js'
import { databaseTargetRefSchema } from '../db/routing.js'
import { WfError } from '../errors.js'
import { pluginInstallationSchema } from '../plugins/loader.js'
import { pdfRendererConfiguration } from '../security/pdf-renderer-transport.js'
import { ollamaConfiguration } from '../security/ollama-transport.js'
import { privateWebhookTargetsSchema, webhookPortsSchema } from '../security/webhook-targets.js'
import { installationPublicUrlSchema } from './installation-public-url.js'

function endpoint(protocols: readonly string[]) {
  return v.string().refine(value => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return Boolean(url.hostname) && protocols.includes(url.protocol)
  }, 'Expected an endpoint URL with a supported protocol.')
}

function isProxyAddress(value: string): boolean {
  const [address = '', prefix, ...extra] = value.split('/')
  const family = isIP(address)
  if (family === 0 || address.includes('%') || extra.length) return false
  return prefix === undefined || (/^(0|[1-9]\d{0,2})$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128))
}
export const trustedProxySchema = v.string().refine(isProxyAddress, 'Expected an IP address or CIDR range.')

const http = endpoint(['http:', 'https:'])
const otlp = http.refine(value => {
  const url = URL.parse(value)
  return url !== null && !url.username && !url.password && !/[?#]/u.test(url.href)
}, 'Expected a collector URL without credentials, query or fragment.')
const storageEndpoint = http.refine(value => {
  const url = URL.parse(value)
  return url !== null && !url.username && !url.password && !/[?#]/u.test(url.href)
}, 'Expected a storage endpoint without credentials, query or fragment.')
export const tenantSmtpRelaySchema = endpoint(['smtp:', 'smtps:']).max(2048).refine(value => {
  const url = URL.parse(value)
  return url !== null && !url.username && !url.password && (url.pathname === '' || url.pathname === '/') && !/[?#]/u.test(url.href)
}, 'Expected an SMTP relay without credentials, path, query or fragment.')
const postgres = endpoint(['postgres:', 'postgresql:'])
const masterKey = v.string().length(44).refine(value => {
  const key = Buffer.from(value, 'base64')
  return key.byteLength === 32 && key.toString('base64') === value
}, 'Expected a 32-byte Base64 master key.')

const confirmationRedirectOrigin = installationPublicUrlSchema.refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.hostname.includes('*') && !url.hostname.endsWith('.')
}, 'Expected a single HTTPS origin without a wildcard.')
const confirmationRedirectOrigins = v.array(confirmationRedirectOrigin).refine(
  origins => new Set(origins.map(origin => new URL(origin).origin)).size === origins.length,
  'Confirmation redirect origins must be unique.',
)

const security = v.strictObject({
  sessionTtlHours: v.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(12),
  mfaRequiredForPlatformAdmins: v.boolean().default(true),
  trustedProxies: v.array(trustedProxySchema).default(() => []),
  webhookPrivateTargets: privateWebhookTargetsSchema.exactOptional(),
  webhookPorts: webhookPortsSchema.exactOptional(),
  tenantSmtpRelays: v.array(tenantSmtpRelaySchema).default(() => []),
  confirmationRedirectOrigins: confirmationRedirectOrigins.exactOptional(),
}).default(() => ({ sessionTtlHours: 12, mfaRequiredForPlatformAdmins: true, trustedProxies: [], tenantSmtpRelays: [] }))

export const wrongformConfigSchema = v.strictObject({
  publicUrl: http,
  database: databasePoolSchema.extend({
    url: postgres,
    platformUrl: postgres.exactOptional(),
    readUrl: postgres.exactOptional(),
    poolSize: databasePoolSchema.shape.poolSize.default(10),
  }),
  databaseTargets: v.record(databaseTargetRefSchema, v.strictObject({
    installationUrl: postgres,
    url: postgres,
    platformUrl: postgres,
    poolSize: databasePoolSchema.shape.poolSize.default(10),
  })).exactOptional(),
  masterKey,
  mode: v.enum(['all', 'api', 'worker']).default('all'),
  httpTls: v.strictObject({
    certificateFile: v.string().refine(value => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute certificate file path.'),
    keyFile: v.string().refine(value => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute private key file path.'),
  }).exactOptional(),
  domainTls: v.strictObject({
    host: v.string().refine(value => isIP(value) !== 0 && !value.includes('%'), 'Expected an IP address.').default('127.0.0.1'),
    port: v.number().int().min(1).max(65_535),
  }).exactOptional(),
  plugins: v.array(pluginInstallationSchema)
    .refine(plugins => new Set(plugins.map(plugin => plugin.id)).size === plugins.length, 'Plugin IDs must be unique.')
    .default(() => []),
  storage: v.strictObject({
    default: v.string().refine(value => value.trim().length > 0, 'Expected a storage adapter name.'),
    localRoot: v.string().refine(value => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute local storage directory.').exactOptional(),
    s3: v.strictObject({
      bucket: v.string().min(1), region: v.string().min(1), endpoint: storageEndpoint.exactOptional(),
      forcePathStyle: v.boolean().default(false),
    }).exactOptional(),
    azure: v.strictObject({ container: v.string().min(1), connectionString: v.string().min(1) }).exactOptional(),
  }),
  antivirus: v.strictObject({
    host: v.string().min(1).max(253).regex(/^[A-Za-z0-9._:-]+$/u),
    port: v.number().int().min(1).max(65_535).default(3310),
  }).exactOptional(),
  pdfRenderer: pdfRendererConfiguration.exactOptional(),
  pdfWorkerRendering: v.boolean().exactOptional(),
  ollama: ollamaConfiguration.exactOptional(),
  smtp: v.strictObject({
    url: endpoint(['smtp:', 'smtps:']),
    from: v.string().refine(value => value.trim().length > 0 && !['\r', '\n', '\0'].some(character => value.includes(character)), 'Expected an SMTP sender.'),
  }).exactOptional(),
  googleSheets: v.strictObject({
    clientId: v.string().min(1).max(512).regex(/^[A-Za-z0-9._-]+$/u),
    clientSecret: v.string().min(1).max(512),
  }).exactOptional(),
  sms: v.strictObject({
    channel: v.string().regex(/^[a-z][a-z0-9-]{1,39}\/sms$/u),
    config: v.record(v.unknown()),
  }).exactOptional(),
  maps: v.strictObject({
    provider: v.string().regex(/^[a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,62}$/u),
    config: v.record(v.unknown()),
  }).exactOptional(),
  security,
  maintenance: v.strictObject({
    pruneDraftHistory: v.boolean().default(false), pruneRespondentRecords: v.boolean().default(false),
    pruneOrphanUploads: v.boolean().default(false), pruneExpiredExports: v.boolean().default(false),
    responseRetentionMaxDays: v.number().int().positive().max(Number.MAX_SAFE_INTEGER).exactOptional(),
  }).exactOptional(),
  telemetry: v.strictObject({ otlpEndpoint: otlp.exactOptional() }).exactOptional(),
})

export type WrongformConfig = v.infer<typeof wrongformConfigSchema>

export function parseWrongformConfig(input: unknown): WrongformConfig {
  const result = wrongformConfigSchema.safeParse(input)
  if (!result.success) {
    const paths = result.error.issues.map(issue => issue.path)
    throw new WfError('validation.wrongform_config', 'Invalid WrongForm configuration', { paths })
  }
  const config = result.data
  const origin = URL.parse(config.publicUrl)
  if (config.googleSheets && (origin?.protocol !== 'https:' || origin.href !== origin.origin + '/')) {
    throw new WfError('validation.wrongform_config', 'Google Sheets requires an HTTPS installation origin', { paths: [['publicUrl']] })
  }
  return config
}
