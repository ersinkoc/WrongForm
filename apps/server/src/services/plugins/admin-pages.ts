import { v } from '@oxog/vld'
import { can, permissionCatalog, pluginIdSchema, tenantIdSchema, textSchema, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { pluginBundleUrl } from '../../http/import-map.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withFormReadScope } from '../forms/form-access.js'
import { noStore } from '../tenancy/platform-records.js'

const id = v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u)
const nav = v.object({ label: textSchema, order: v.number().int().exactOptional() })
const declaration = v.object({
  id, path: v.string().regex(/^\/(?:settings\/)?[a-z][a-z0-9-]{0,62}$/u),
  title: textSchema, permission: v.enum(permissionCatalog), nav: nav.exactOptional(),
})
const descriptor = v.object({ pluginId: pluginIdSchema, id, path: v.string(), title: textSchema, moduleUrl: v.string(), nav: nav.exactOptional() })
const catalog = v.object({ tenantId: tenantIdSchema, pages: v.array(descriptor) })
type Catalog = v.infer<typeof catalog>
type Kernel = Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'listClientBundles'>

export function createAdminPagesRoute(kernel: Kernel): HttpRoute {
  const withScope = withFormReadScope(kernel)
  return {
    path: '/api/v1/admin-pages', method: 'get', operationId: 'listAdminPages',
    summary: 'List administration pages available to the active organization member',
    authentication: 'required', responses: { 200: { description: 'Administration pages', schema: catalog } },
    async handler() {
      if (kernel.requests.require().actor?.kind !== 'user') throw new WfError('auth.forbidden', 'A member session is required')
      const scope = await withScope((_tx, current) => Promise.resolve(current))
      if (kernel.registries.adminPages.list().length === 0) return jsonResponse({ tenantId: scope.tenantId, pages: [] }, 200, noStore)
      const bundles = (await kernel.listClientBundles(scope.tenantId)).filter(bundle => bundle.entry === 'builder')
      const urls = new Map(bundles.map(bundle => [bundle.pluginId, pluginBundleUrl(bundle)]))
      const pages: Catalog['pages'] = []
      const paths = new Set<string>()
      for (const entry of kernel.registries.adminPages.list({ pluginIds: [...urls.keys()] })) {
        const info = declaration.safeParse(entry)
        const moduleUrl = urls.get(entry.pluginId)
        if (!moduleUrl || !info.success) continue
        const { id, title, nav, permission } = info.data
        const path = '/admin/extensions/' + entry.pluginId + info.data.path
        if (paths.has(path)) continue
        paths.add(path)
        if (can(scope.permissions, permission)) pages.push({ pluginId: entry.pluginId, id, title, path, moduleUrl, ...(nav && { nav }) })
      }
      pages.sort((left, right) => (left.nav?.order ?? 0) - (right.nav?.order ?? 0) || left.path.localeCompare(right.path, 'en'))
      return jsonResponse({ tenantId: scope.tenantId, pages }, 200, noStore)
    },
  }
}
