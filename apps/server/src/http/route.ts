import type { v } from '@oxog/vld'
import type { RateLimitRule, RequestContext } from '@wrongform/kernel'

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options' | 'head'
export type JsonSchemaSource = v.Schema<unknown, unknown, unknown>

export type PublishedFramePolicy = 'public-web' | readonly string[]

export interface CustomDomainScope {
  readonly origin: string
  readonly tenantId: string
}

export interface HttpRequest {
  readonly request: Request
  readonly requestId: string
  readonly clientIp: string | null
  readonly cspNonce: string
  readonly customDomain?: CustomDomainScope
  readonly params: Readonly<Record<string, string>>
  readonly allowPublishedWasm?: () => void
  readonly allowAdminWasm?: () => void
  readonly setPublishedFramePolicy?: (policy: PublishedFramePolicy) => void
  readonly consumeRateLimit: (rule: RateLimitRule) => Promise<void>
}

export type HttpParameter = {
  readonly name: string
  readonly schema: JsonSchemaSource
} & (
  | { readonly in: 'path'; readonly required: true }
  | { readonly in: 'query'; readonly required: boolean; readonly repetition?: 'handler' }
  | { readonly in: 'header'; readonly required: boolean }
)

export interface HttpResponseContract {
  readonly description: string
  readonly contentType?: 'text/event-stream' | 'application/octet-stream' | 'application/pdf' | 'image/png' | 'application/samlmetadata+xml'
  readonly schema?: JsonSchemaSource
  readonly headers?: Readonly<Record<string, JsonSchemaSource>>
}

export interface HttpRoute {
  readonly method: HttpMethod
  readonly path: `/${string}`
  readonly operationId: string
  readonly summary: string
  readonly authentication?: 'optional' | 'required' | 'platform'
  readonly rateLimit?: (request: HttpRequest, scope: RequestContext) => RateLimitRule | null | Promise<RateLimitRule | null>
  readonly parameters?: readonly HttpParameter[]
  readonly framePolicy?: 'published-form'
  readonly scriptPolicy?: 'published-form' | 'admin-preview'
  readonly requestBody?: JsonSchemaSource
  readonly responses: Readonly<Record<number, HttpResponseContract>>
  readonly handler: (event: HttpRequest) => Response | Promise<Response>
}

export function routePath(route: HttpRoute): string {
  const names = new Set<string>()
  const segments = route.path.split('/').map(segment => {
    const match = /^\{([a-zA-Z][a-zA-Z0-9_]*)\}$/.exec(segment)
    if (match?.[1]) {
      const name = match[1]
      if (names.has(name)) throw new TypeError(`Repeated path parameter in ${route.path}`)
      names.add(name)
      return `:${name}`
    }
    if (/[{}?:#*]/.test(segment)) throw new TypeError(`Invalid route template ${route.path}`)
    return segment
  })
  const documented = route.parameters?.filter(parameter => parameter.in === 'path') ?? []
  if (documented.length !== names.size || documented.some(parameter => !names.delete(parameter.name))) {
    throw new TypeError(`Undocumented path parameters in ${route.path}`)
  }
  return segments.join('/')
}
