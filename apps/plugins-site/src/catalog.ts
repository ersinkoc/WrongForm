import { v } from '@oxog/vld'

const packageEntry = v.strictObject({
  id: v.string().regex(/^[a-z][a-z0-9-]{1,39}$/u),
  name: v.string(),
  version: v.string(),
  engine: v.string(),
  title: v.record(v.string()),
  description: v.record(v.string()),
  contributions: v.array(v.string()),
  permissions: v.array(v.string()),
  source: v.string().regex(/^plugins\/(?:examples\/)?[a-z][a-z0-9-]*$/u),
  compatible: v.boolean(),
})

export const registryPackageName = v.string().max(214).regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u)
export const registryVersion = v.string().max(128).regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u)
export const registryManifest = v.strictObject({
  title: v.record(v.string()),
  description: v.record(v.string()),
  engine: v.string(),
  contributions: v.array(v.string()),
  permissions: v.array(v.string()),
})

export const conformanceStatus = v.enum(['passed', 'failed', 'untested'])
export type ConformanceStatus = v.infer<typeof conformanceStatus>

export const registryCatalog = v.strictObject({
  state: v.enum(['checked', 'partial', 'unavailable']),
  items: v.array(v.strictObject({
    name: registryPackageName,
    version: registryVersion,
    description: v.string(),
    provenance: v.enum(['verified', 'absent', 'unverified']),
    manifest: registryManifest.exactOptional(),
    conformance: conformanceStatus.default('untested'),
  })),
})

export type RegistryCatalog = v.infer<typeof registryCatalog>
export type RegistryEntry = RegistryCatalog['items'][number]

export const catalogSchema = v.strictObject({
  kernel: v.string(),
  checkedAt: v.iso.datetime(),
  items: v.array(packageEntry),
  registry: registryCatalog.exactOptional(),
})
export type Catalog = v.infer<typeof catalogSchema>
export type CatalogEntry = Catalog['items'][number]
