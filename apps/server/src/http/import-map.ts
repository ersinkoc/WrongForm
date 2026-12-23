import { v } from '@oxog/vld'
import { bundleIntegritySchema, runsPublishedPlugin } from '@wrongform/kernel'
import type { ClientPluginBundle, ClientPluginEntry } from '@wrongform/kernel'

const validationOrigin = 'https://wrongform.invalid'
const sharedModuleSchema = v.strictObject({
  url: v.string().refine(value => {
    if (!value.startsWith('/') || !URL.canParse(value, validationOrigin)) return false
    const url = new URL(value, validationOrigin)
    return url.origin === validationOrigin && url.pathname + url.search === value
  }, 'Expected a canonical same-origin module URL.'),
  integrity: bundleIntegritySchema,
})
export type SharedModule = Readonly<v.infer<typeof sharedModuleSchema>>

export interface ImportMapSelection {
  readonly entry: ClientPluginEntry | readonly ClientPluginEntry[]
  readonly pluginIds?: ReadonlySet<string>
  readonly pluginVersions?: Readonly<Record<string, string>>
}

export interface ClientImportMap {
  readonly imports: Readonly<Record<string, string>>
  readonly integrity: Readonly<Record<string, string>>
}

export function pluginBundlePath({ pluginId, version, entry }: Pick<ClientPluginBundle, 'pluginId' | 'version' | 'entry'>): string {
  return `/_plugins/${pluginId}/${version}/${entry}.js`
}

export function pluginBundleUrl(bundle: ClientPluginBundle): string {
  const path = pluginBundlePath(bundle)
  const digest = Buffer.from(bundle.integrity.slice('sha256-'.length), 'base64').toString('base64url')
  return `${path}?v=${digest}`
}

export function createImportMapBuilder(
  sharedModules: Readonly<Record<string, SharedModule>>,
  sharedIntegrity: Readonly<Record<string, string>> = {},
) {
  const shared = Object.entries(sharedModules).map(([specifier, asset]) => [specifier, sharedModuleSchema.parse(asset)] as const)
  const integrityEntries = Object.entries(sharedIntegrity).map(([url, integrity]) => sharedModuleSchema.parse({ url, integrity }))
  return (bundles: readonly ClientPluginBundle[], { entry, pluginIds, pluginVersions }: ImportMapSelection): ClientImportMap => {
    const entries = typeof entry === 'string' ? [entry] : entry
    const imports = new Map<string, string>()
    const integrity = new Map(integrityEntries.map(asset => [asset.url, asset.integrity]))
    const add = (specifier: string, asset: SharedModule) => {
      if (imports.has(specifier) || (integrity.has(asset.url) && integrity.get(asset.url) !== asset.integrity)) {
        throw new TypeError('Conflicting import map entries')
      }
      imports.set(specifier, asset.url)
      integrity.set(asset.url, asset.integrity)
    }
    for (const [specifier, asset] of shared) add(specifier, asset)
    for (const bundle of bundles) {
      if (!entries.includes(bundle.entry) || (pluginIds && !pluginIds.has(bundle.pluginId))) continue
      if (pluginVersions) {
        const published = Object.hasOwn(pluginVersions, bundle.pluginId) ? pluginVersions[bundle.pluginId] : undefined
        if (published === undefined || !runsPublishedPlugin(bundle, published)) continue
      }
      add(`@wrongform/plugin-${bundle.pluginId}/${bundle.entry}`, {
        url: pluginBundleUrl(bundle), integrity: bundle.integrity,
      })
    }
    return { imports: Object.fromEntries(imports), integrity: Object.fromEntries(integrity) }
  }
}
