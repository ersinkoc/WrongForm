import { v } from '@oxog/vld'
import { clientPluginEntryNames, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { createImportMapBuilder, pluginBundlePath, pluginBundleUrl } from './import-map.js'
import type { ClientImportMap, ImportMapSelection, SharedModule } from './import-map.js'
import { javascriptResponse } from './javascript-response.js'
import type { HttpRoute } from './route.js'

export interface PluginAssetsOptions {
  readonly kernel: Pick<WrongformKernel, 'listClientBundles' | 'readClientBundle'>
  readonly development?: boolean
  readonly sharedModules?: Readonly<Record<string, SharedModule>>
  readonly sharedIntegrity?: Readonly<Record<string, string>>
}

export interface PluginAssets {
  readonly route: HttpRoute
  importMap(tenantId: string | null, selection: ImportMapSelection): Promise<ClientImportMap>
}

function bundleNotFound() {
  return new WfError('plugin.bundle.not_found', 'The requested client bundle was not found')
}

export function createPluginAssets({ kernel, development = false, sharedModules = {}, sharedIntegrity }: PluginAssetsOptions): PluginAssets {
  const createImportMap = createImportMapBuilder(sharedModules, sharedIntegrity)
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
      if (!bundle || (url.search && url.pathname + url.search !== pluginBundleUrl(bundle))) {
        throw bundleNotFound()
      }
      const cacheControl = development ? 'no-store' : url.search ? undefined : 'no-cache'
      return javascriptResponse(bundle.bytes, cacheControl)
    },
  }
  return {
    route,
    async importMap(tenantId, selection) {
      return createImportMap(tenantId === null ? [] : await kernel.listClientBundles(tenantId), selection)
    },
  }
}
