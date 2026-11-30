import { v } from '@oxog/vld'
import { pluginIdSchema, textSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'
import { registryNames } from '../registry/catalog.js'
import { runtimeConfigSchema } from './config.js'
import type { PluginConfigSchema } from './config.js'
import { pluginPermissionSchema } from './permissions.js'
import { versionRangeSchema, versionSchema } from './versions.js'

export { satisfiesVersionRange, versionSchema } from './versions.js'

export const clientPluginEntryNames = ['runtime', 'builder', 'print'] as const
export const pluginEntryNames = ['server', ...clientPluginEntryNames] as const
export type ClientPluginEntry = (typeof clientPluginEntryNames)[number]
const nonBlank = v.string().refine(value => value.trim().length > 0, 'Must not be blank.')
const localizedText: v.Schema<Record<string, string>, unknown, unknown> = textSchema
export const bundleIntegritySchema = v.string().regex(/^sha256-[a-zA-Z0-9+/]{42}[AEIMQUYcgkosw048]=$/)

const entrySchema = v.strictObject({
  server: v.literal('./server.js').optional(),
  runtime: v.literal('./runtime.js').optional(),
  builder: v.literal('./builder.js').optional(),
  print: v.literal('./print.js').optional(),
})
const integritySchema = v.strictObject({
  server: bundleIntegritySchema.optional(),
  runtime: bundleIntegritySchema.optional(),
  builder: bundleIntegritySchema.optional(),
  print: bundleIntegritySchema.optional(),
})
const distinct = (names: readonly string[]): boolean => new Set(names).size === names.length
const secretDeclarationSchema = v.strictObject({
  name: nonBlank,
  scope: v.enum(['platform', 'tenant']),
  label: localizedText,
})
export type PluginSecretDeclaration = v.infer<typeof secretDeclarationSchema>

export const pluginManifestSchema = v.strictObject({
  id: pluginIdSchema,
  version: versionSchema,
  engine: versionRangeSchema,
  trust: v.enum(['core', 'platform']),
  author: nonBlank,
  license: nonBlank,
  homepage: v.url().optional(),
  displayName: localizedText,
  description: localizedText,
  dependsOn: v.record<string, string>(pluginIdSchema, versionRangeSchema).default({}),
  functionsNamespace: nonBlank.optional(),
  contributes: v.array(v.enum(registryNames)).refine(distinct, 'Registry names must be unique.').default([]),
  permissions: v.array<string>(pluginPermissionSchema).refine(distinct, 'Permissions must be unique.').default([]),
  config: v.record(v.unknown()).optional(),
  configScope: v.enum(['platform', 'tenant', 'both']).optional(),
  secrets: v.array<PluginSecretDeclaration>(secretDeclarationSchema)
    .refine(secrets => distinct(secrets.map(secret => secret.name)), 'Secret names must be unique.').default([]),
  entries: entrySchema,
  integrity: integritySchema,
}).refine(manifest => pluginEntryNames.every(entry => (
  (manifest.entries[entry] !== undefined) === (manifest.integrity[entry] !== undefined)
)), 'Each bundle entry must have a matching integrity value.')

export type PluginManifest = v.infer<typeof pluginManifestSchema>

type PluginEntry = (typeof pluginEntryNames)[number]
const sourcePath = v.string().refine(path => path.startsWith('./') && path.length > 2 &&
  !path.includes('\\') && !path.includes('\0') && !path.split('/').slice(1).some(part => !part || part === '.' || part === '..'),
'Expected a package-relative entry path.')
const sourceEntriesSchema = v.strictObject({
  server: sourcePath.optional(), runtime: sourcePath.optional(),
  builder: sourcePath.optional(), print: sourcePath.optional(),
})
const sourceRecord = v.record(v.unknown())

export interface PreparedSourceManifest {
  readonly manifest: PluginManifest
  readonly sourceEntries: Readonly<Partial<Record<PluginEntry, string | undefined>>>
  readonly configSchema?: PluginConfigSchema
}

export function prepareSourceManifest(input: unknown, integrity: Readonly<Partial<Record<PluginEntry, string>>>): PreparedSourceManifest {
  const source = sourceRecord.safeParse(input)
  if (!source.success) throw new WfError('plugin.invalid_manifest', 'Invalid plugin source manifest')
  const { entries: paths, config, ...metadata } = source.data
  const entries = sourceEntriesSchema.safeParse(paths)
  const configResult = runtimeConfigSchema.optional().safeParse(config)
  if (!entries.success || !configResult.success) {
    throw new WfError('plugin.invalid_manifest', 'Invalid plugin source paths or configuration')
  }
  const schema = configResult.data
  if ((schema === undefined) !== (metadata.configScope === undefined) ||
      (schema !== undefined && (entries.data.server === undefined || typeof schema.toJSONSchema !== 'function'))) {
    throw new WfError('plugin.invalid_manifest', 'Plugin configuration requires a vld schema, scope and server entry')
  }
  const distributionEntries = Object.fromEntries(pluginEntryNames
    .filter(name => entries.data[name] !== undefined)
    .map(name => [name, `./${name}.js`]))
  const manifest = parsePluginManifest({
    ...metadata, entries: distributionEntries, integrity, ...(schema ? { config: schema.toJSONSchema() } : {}),
  })
  return { manifest, sourceEntries: entries.data, ...(schema ? { configSchema: schema } : {}) }
}

export function parsePluginManifest(input: unknown): PluginManifest {
  const parsed = pluginManifestSchema.safeParse(input)
  if (!parsed.success) {
    throw new WfError('plugin.invalid_manifest', 'Invalid plugin distribution manifest', { issues: parsed.error.issues })
  }
  return parsed.data
}
