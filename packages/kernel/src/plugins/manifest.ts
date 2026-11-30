import { v } from '@oxog/vld'
import { pluginIdSchema, textSchema } from '@wrongform/schema'
import { WfError } from '../errors.js'
import { registryNames } from '../registry/catalog.js'
import { pluginPermissionSchema } from './permissions.js'
import { versionRangeSchema, versionSchema } from './versions.js'

export { versionSchema } from './versions.js'

export const pluginEntryNames = ['server', 'runtime', 'builder', 'print'] as const
const nonBlank = v.string().refine(value => value.trim().length > 0, 'Must not be blank.')
const localizedText: v.Schema<Record<string, string>, unknown, unknown> = textSchema
const sriSchema = v.string().regex(/^sha256-[a-zA-Z0-9+/]{42}[AEIMQUYcgkosw048]=$/)

const entrySchema = v.strictObject({
  server: v.literal('./server.js').optional(),
  runtime: v.literal('./runtime.js').optional(),
  builder: v.literal('./builder.js').optional(),
  print: v.literal('./print.js').optional(),
})
const integritySchema = v.strictObject({
  server: sriSchema.optional(),
  runtime: sriSchema.optional(),
  builder: sriSchema.optional(),
  print: sriSchema.optional(),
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

export function parsePluginManifest(input: unknown): PluginManifest {
  const parsed = pluginManifestSchema.safeParse(input)
  if (!parsed.success) {
    throw new WfError('plugin.invalid_manifest', 'Invalid plugin distribution manifest', { issues: parsed.error.issues })
  }
  return parsed.data
}
