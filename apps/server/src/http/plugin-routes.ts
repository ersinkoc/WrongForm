import { WfError } from '@wrongform/kernel'
import type { PluginHttpRoute, RegisteredContribution, WrongformKernel } from '@wrongform/kernel'
import { readJsonPayload } from './json.js'
import type { HttpRequest } from './route.js'

export interface PluginRouteHost extends Pick<WrongformKernel, 'requests'> {
  readonly plugins: Pick<WrongformKernel['plugins'], 'status'>
  readonly registries: Pick<WrongformKernel['registries'], 'httpRoutes'>
}

type Route = RegisteredContribution<PluginHttpRoute>
type Params = Readonly<Record<string, string>>
interface Match { readonly route: Route; readonly params: Params }

function matchParams(route: Route, segments: readonly string[]): Params | undefined {
  if (route.segments.length !== segments.length) return
  const params: [string, string][] = []
  for (const [index, pattern] of route.segments.entries()) {
    const segment = segments[index]
    if (!segment) return
    if ('literal' in pattern) {
      if (pattern.literal !== segment) return
    } else {
      try {
        const value = decodeURIComponent(segment)
        if (value.includes('/') || value.includes('\\') || value.includes('\0')) return
        params.push([pattern.parameter, value])
      } catch { return }
    }
  }
  return Object.freeze(Object.fromEntries(params))
}

function matchMethod(routes: readonly Route[], method: string, segments: readonly string[]): Match | undefined {
  let selected: Match | undefined
  for (const route of routes) {
    if (route.method !== method || (selected && selected.route.specificity >= route.specificity)) continue
    const params = matchParams(route, segments)
    if (params) selected = { route, params }
  }
  return selected
}

export function findPluginRoute(host: PluginRouteHost, request: Request): Match | undefined {
  const match = /^\/api\/v1\/plugins\/([a-z][a-z0-9-]{1,39})\/(.*)$/u.exec(new URL(request.url).pathname)
  const pluginId = match?.[1]
  if (!pluginId || host.plugins.status(pluginId)?.state !== 'ready') return
  const path = match[2] ?? ''
  const segments = path === '' ? [] : path.split('/')
  const routes = host.registries.httpRoutes.byPlugin(pluginId)
  return matchMethod(routes, request.method, segments) ?? (request.method === 'HEAD' ? matchMethod(routes, 'GET', segments) : undefined)
}

export function pluginRouteNotFound(): WfError {
  return new WfError('http.not_found', 'The requested route was not found')
}

export async function invokePluginRoute(host: PluginRouteHost, route: Route, { request, params }: HttpRequest): Promise<Response> {
  const { actor, tenantId, permissions } = host.requests.require()
  if ((route.auth === 'admin' && actor?.kind !== 'user') ||
    (route.auth === 'apiKey' && actor?.kind !== 'apiKey') || actor?.kind === 'respondent' ||
    (route.auth !== 'public' && tenantId === null)) {
    throw new WfError('auth.forbidden', 'This credential is not accepted for the plugin route')
  }
  const routes = host.registries.httpRoutes
  if (tenantId !== null && !(await routes.forTenant(tenantId)).includes(route)) throw pluginRouteNotFound()
  if (route.permission !== undefined && (tenantId === null || !permissions.tenant.has(route.permission))) {
    throw new WfError('auth.forbidden', 'The plugin route requires a tenant permission')
  }
  if (host.plugins.status(route.pluginId)?.state !== 'ready' || routes.get(route.fullName) !== route) throw pluginRouteNotFound()
  const response = await route.invoke(request, tenantId, params, () => readJsonPayload(request))
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}
