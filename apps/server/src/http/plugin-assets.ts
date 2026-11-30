import { v } from '@oxog/vld'
import { clientPluginEntryNames, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { createImportMapBuilder, pluginBundlePath, pluginBundleUrl } from './import-map.js'
import type { ClientImportMap, ImportMapSelection, SharedModule } from './import-map.js'
import type { HttpRoute } from './route.js'

export interface PluginAssetsOptions {
  readonly kernel: Pick<WrongformKernel, 'listClientBundles' | 'readClientBundle'>
  readonly development?: boolean
  readonly sharedModules?: Readonly<Record<string, SharedModule>>
}

export interface PluginAssets {
  readonly route: HttpRoute
  importMap(tenantId: string, selection: ImportMapSelection): Promise<ClientImportMap>
}

function bundleNotFound() {
  return new WfError('plugin.bundle.not_found', 'The requested client bundle was not found')
}

export function createPluginAssets({ kernel, development = false, sharedModules = {} }: PluginAssetsOptions): PluginAssets {
  const createImportMap = createImportMapBuilder(sharedModules, development)
  const route: HttpRoute = {
    method: 'get',
    path: '/_plugins/{pluginId}/{version}/{file}',
    operationId: 'getPluginClientBundle',
    summary: 'Get a versioned plugin client bundle',
    parameters: ['pluginId', 'version', 'file'].map(name => ({ name, in: 'path', required: true, schema: v.string() })),
    responses: { 200: { description: 'The verified JavaScript module' } },
    async handler({ request, params }) {
      const { pluginId, version, file } = params
      const entry = clientPluginEntryNames.find(name => file === `${name}.js`)
      if (!pluginId || !version || !entry) throw bundleNotFound()
      const url = new URL(request.url)
      if (url.pathname !== pluginBundlePath({ pluginId, version, entry })) throw bundleNotFound()
      const bundle = await kernel.readClientBundle(pluginId, version, entry)
      if (!bundle || (url.search && url.pathname + url.search !== pluginBundleUrl(bundle, development))) {
        throw bundleNotFound()
      }
      return new Response(bundle.bytes, { headers: {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': String(bundle.bytes.byteLength),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': development ? 'no-store' : 'public, max-age=31536000, immutable',
      } })
    },
  }
  return {
    route,
    async importMap(tenantId, selection) {
      return createImportMap(await kernel.listClientBundles(tenantId), selection)
    },
  }
}
