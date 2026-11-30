import { v } from '@oxog/vld'
import type { HttpMethod, PluginRouteOptions, RouteHandler } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import type { Contribution } from '../registry/registry.js'
import { runtimeConfigSchema } from './config.js'

const methods = v.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const routeOptions = v.strictObject({
  auth: v.enum(['admin', 'apiKey', 'public']),
  permission: v.string().regex(/^\S+$/u).exactOptional(),
  bodySchema: runtimeConfigSchema.exactOptional(),
})
const parameter = /^\{([a-zA-Z][a-zA-Z0-9_]*)\}$/u
const literal = /^[a-zA-Z0-9._~-]+$/u
type RouteSegment = { readonly literal: string } | { readonly parameter: string }

export interface PluginHttpRoute extends Contribution {
  readonly method: HttpMethod
  readonly path: string
  readonly segments: readonly RouteSegment[]
  readonly auth: PluginRouteOptions['auth']
  readonly permission?: string
  readonly specificity: string
  invoke(request: Request, tenantId: string | null, params: Readonly<Record<string, string>>, readBody: () => Promise<unknown>): Promise<Response>
}

function routeSegments(path: string): readonly RouteSegment[] {
  if (path === '/') return []
  if (typeof path !== 'string' || !path.startsWith('/')) {
    throw new WfError('plugin.invalid_route', 'Expected a plugin-local HTTP path')
  }
  const names = new Set<string>()
  return path.slice(1).split('/').map(segment => {
    const name = parameter.exec(segment)?.[1]
    if (name !== undefined && !names.has(name)) {
      names.add(name)
      return Object.freeze({ parameter: name })
    }
    if (literal.test(segment) && segment !== '.' && segment !== '..') return Object.freeze({ literal: segment })
    throw new WfError('plugin.invalid_route', 'Invalid HTTP path segment or repeated parameter')
  })
}

export function createPluginHttpRoute<Body>(
  method: HttpMethod,
  path: string,
  handler: RouteHandler<Body>,
  options: PluginRouteOptions<Body>,
  requireActive: () => void,
): PluginHttpRoute {
  const parsed = routeOptions.safeParse(options)
  if (!methods.safeParse(method).success || !parsed.success || typeof handler !== 'function') {
    throw new WfError('plugin.invalid_route', 'Invalid HTTP method, handler or route options')
  }
  const { auth, permission } = parsed.data
  const { bodySchema } = options
  const segments = Object.freeze(routeSegments(path))
  const shape = segments.map(segment => 'literal' in segment ? segment.literal : '{}').join('/')
  const specificity = segments.map(segment => 'literal' in segment ? '1' : '0').join('')
  return {
    name: `${method}:${encodeURIComponent(shape)}`, method, path, segments, auth, specificity,
    ...(permission === undefined ? {} : { permission }),
    async invoke(request, tenantId, params, readBody) {
      requireActive()
      if (!bodySchema) {
        // The SDK leaves Body unspecified when the plugin omits its schema.
        return handler(request, { tenantId, params, body: undefined as Body, signal: request.signal })
      }
      const payload = await readBody()
      requireActive()
      const body = bodySchema.safeParse(payload)
      if (!body.success) throw new WfError('validation.failed', 'The request body failed validation', { issues: body.error.issues })
      return handler(request, { tenantId, params, body: body.data, signal: request.signal })
    },
  }
}
