import { randomBytes } from 'node:crypto'
import { newId, RequestContextStore, toProblem, WfError } from '@wrongform/kernel'
import type { HookLogger, RateLimitDecision, RateLimiter, RateLimitRule, RequestContext } from '@wrongform/kernel'
import { Hono } from 'hono'
import type { Context } from 'hono'
import type { HttpTelemetry, TelemetryRoute } from '../telemetry/http-telemetry.js'
import type { AdminSpa } from './admin-spa.js'
import { createClientIpResolver } from './client-ip.js'
import { findPluginRoute, invokePluginRoute, pluginRouteNotFound } from './plugin-routes.js'
import type { PluginRouteHost } from './plugin-routes.js'
import { routePath } from './route.js'
import type { CustomDomainScope, HttpParameter, HttpRequest, HttpRoute, PublishedFramePolicy } from './route.js'
import { checkSessionCsrf, createResponsePolicy } from './security.js'
import type { HttpIdentity, HttpSecurityOptions } from './security.js'
import { parseUrlEncoded } from './url-encoded.js'

type RequestBindings = {
  readonly scope: RequestContext
  readonly cspNonce: string
  rateLimit?: RateLimitDecision
  publishedFramePolicy?: PublishedFramePolicy
  documentWasm?: true
  customDomain?: CustomDomainScope
  telemetryRoute?: TelemetryRoute
  handledException?: true
  authenticated?: true
}
type ServerEnvironment = { Bindings: RequestBindings }
type RouteBehavior = Pick<HttpRoute, 'authentication' | 'parameters' | 'rateLimit' | 'handler' | 'framePolicy' | 'scriptPolicy'> & {
  readonly anonymousOnSuspension?: true
}

function problemResponse(error: unknown, requestId: string): Response {
  const problem = toProblem(error, requestId)
  return Response.json(problem, {
    status: problem.status,
    headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' },
  })
}

function readQueryParameters(request: Request, parameters: readonly HttpParameter[]) {
  const declared = parameters.filter(parameter => parameter.in === 'query')
  if (!declared.length) return undefined
  const url = new URL(request.url)
  // These routes must preserve their own failure responses for malformed proofs.
  if (declared.some(parameter => parameter.repetition === 'handler')) return url.searchParams
  try {
    return parseUrlEncoded(url.search.slice(1))
  } catch {
    const message = 'Use valid UTF-8 percent encoding in the query'
    throw new WfError('validation.failed', message, {
      issues: [{ path: ['query'], code: 'invalid_encoding', message }],
    })
  }
}

function readParameter(request: Request, query: URLSearchParams | undefined, params: Record<string, string>, parameter: HttpParameter) {
  switch (parameter.in) {
    case 'path': return params[parameter.name]
    case 'query': {
      const [value, repeated] = query?.getAll(parameter.name) ?? []
      if (repeated !== undefined && parameter.repetition !== 'handler') {
        const message = 'Send the query parameter only once'
        throw new WfError('validation.failed', message, {
          issues: [{ path: [parameter.name], code: 'duplicate_parameter', message }],
        })
      }
      return value
    }
    case 'header': return request.headers.get(parameter.name) ?? undefined
  }
}

function validateParameters(request: Request, params: Record<string, string>, parameters: readonly HttpParameter[]) {
  const query = readQueryParameters(request, parameters)
  for (const parameter of parameters) {
    const value = readParameter(request, query, params, parameter)
    if (value === undefined && !parameter.required) continue
    const parsed = parameter.schema.safeParse(value)
    if (!parsed.success) {
      const issues = parsed.error.issues.map(issue => ({
        path: [parameter.name, ...issue.path], code: issue.code, message: issue.message,
      }))
      throw new WfError('validation.failed', 'A request parameter failed validation', { issues })
    }
  }
}

function privateResponsePath(path: string): boolean {
  return /^\/(?:api|files)(?:\/|$)/u.test(path)
}

function rejectionWarning(status: number): string | undefined {
  switch (status) {
    case 400:
    case 413:
    case 415:
    case 422: return 'HTTP request rejected'
    case 402: return 'HTTP business rule refused'
    case 403: return 'HTTP access denied'
    case 429: return 'HTTP request rate limited'
  }
}

export interface HttpApp {
  fetch(request: Request, peerAddress?: string): Promise<Response>
}

export function createHttpAdapter(
  routes: readonly HttpRoute[],
  { security = {}, rateLimiter, adminSpa, pluginRoutes, telemetry, failureLogger }: {
    readonly security?: HttpSecurityOptions
    readonly rateLimiter?: Pick<RateLimiter, 'consume'>
    readonly adminSpa?: AdminSpa
    readonly pluginRoutes?: PluginRouteHost
    readonly telemetry?: HttpTelemetry
    readonly failureLogger?: HookLogger
  } = {},
): HttpApp {
  const requests = security.requests ?? pluginRoutes?.requests ?? new RequestContextStore()
  if (pluginRoutes && requests !== pluginRoutes.requests) throw new TypeError('Plugin routes require the kernel request context')
  const resolveClientIp = createClientIpResolver(security.trustedProxies ?? [])
  const applyResponsePolicy = createResponsePolicy(security.publicUrl)
  const router = new Hono<ServerEnvironment>()
  router.notFound(context => problemResponse(new WfError('http.not_found', 'The requested route was not found'), context.env.scope.requestId))
  router.onError((error, context) => {
    context.env.handledException = true
    return problemResponse(error, context.env.scope.requestId)
  })

  function handle(route: RouteBehavior, resolvedParams?: Readonly<Record<string, string>>) {
    return async (context: Context<ServerEnvironment>) => {
      const request = context.req.raw
      const params = resolvedParams ?? context.req.param()
      const { scope, cspNonce, customDomain } = context.env
      const consumeRateLimit = async (rule: RateLimitRule) => {
        if (!rateLimiter) throw new WfError('rate_limit.not_configured', 'This HTTP route requires a rate limiter')
        const decision = await rateLimiter.consume(rule)
        context.env.rateLimit = decision
        if (!decision.allowed) throw new WfError('rate_limited', 'The request rate limit has been reached')
      }
      const input: HttpRequest = {
        request, params, requestId: scope.requestId, clientIp: scope.clientIp ?? null, cspNonce, consumeRateLimit,
        ...(customDomain && { customDomain }),
        ...(route.scriptPolicy === 'published-form' && { allowPublishedWasm: () => { context.env.documentWasm = true } }),
        ...(route.scriptPolicy === 'admin-preview' && { allowAdminWasm: () => { context.env.documentWasm = true } }),
        ...(route.framePolicy === 'published-form' && {
          setPublishedFramePolicy: (policy: PublishedFramePolicy) => { context.env.publishedFramePolicy = policy },
        }),
      }
      let identity: HttpIdentity | null | undefined
      if (route.authentication) {
        try {
          identity = await (route.authentication === 'platform' ? security.authenticatePlatform?.(input) : security.authenticate?.(input))
        } catch (error) {
          if (!route.anonymousOnSuspension || !(error instanceof WfError) || error.code !== 'tenant.suspended') throw error
        }
      }
      const dispatch = async () => {
        if (route.rateLimit && rateLimiter) {
          const rule = await route.rateLimit(input, requests.require())
          if (rule) await consumeRateLimit(rule)
        }
        if (route.parameters?.length) validateParameters(request, params, route.parameters)
        return route.handler(input)
      }
      if (!identity) {
        if (route.authentication === 'required' || route.authentication === 'platform') {
          throw new WfError('auth.unauthenticated', 'Authentication is required')
        }
        return dispatch()
      }
      context.env.authenticated = true
      checkSessionCsrf(request, identity)
      const expectedTenant = request.headers.get('x-wf-tenant')
      if (route.authentication === 'required' && expectedTenant !== null && expectedTenant !== identity.tenantId) {
        throw new WfError('conflict.tenant_changed', 'The active tenant has changed')
      }
      if (route.authentication === 'required' && identity.kind !== 'respondent' && identity.tenantId) {
        await security.enforceTenantNetwork?.(identity.tenantId, input.clientIp)
      }
      return requests.run({
        ...scope,
        tenantId: identity.tenantId,
        actor: { kind: identity.kind === 'session' ? 'user' : identity.kind, id: identity.id },
        permissions: identity.permissions,
        locale: identity.locale ?? scope.locale,
      }, dispatch)
    }
  }
  // Hono routes HEAD through GET while preserving the original request method.
  const matchingOrder = [...routes.filter(route => route.method === 'head'), ...routes.filter(route => route.method !== 'head')]
  for (const route of matchingOrder) {
    if (route.rateLimit && !rateLimiter) throw new TypeError(`Missing rate limiter for route ${route.operationId}`)
    const dispatch = handle(route)
    const headOnly = route.method === 'head'
    router.on(headOnly ? 'GET' : route.method.toUpperCase(), routePath(route), (context, next) => {
      if (headOnly && context.req.raw.method !== 'HEAD') return next()
      context.env.telemetryRoute = route
      return dispatch(context)
    })
  }
  if (pluginRoutes) {
    router.all('/api/v1/plugins/:pluginId/*', context => {
      const match = findPluginRoute(pluginRoutes, context.req.raw)
      if (!match) throw pluginRouteNotFound()
      context.env.telemetryRoute = { path: '/api/v1/plugins/{pluginId}/{path}', operationId: 'pluginRoute' }
      const { route, params } = match
      return handle({
        authentication: route.auth === 'public' && route.permission === undefined ? 'optional' : 'required',
        handler: event => invokePluginRoute(pluginRoutes, route, event),
      }, params)(context)
    })
  }
  if (adminSpa) {
    const home = handle({
      handler(request) {
        if (request.customDomain) throw new WfError('http.not_found', 'The requested route was not found')
        return adminSpa.render(request, null)
      },
    })
    router.get('/', context => {
      context.env.telemetryRoute = { path: '/', operationId: 'serveInstallationHome' }
      return home(context)
    })
    const render = handle({
      authentication: 'optional',
      anonymousOnSuspension: true,
      scriptPolicy: 'admin-preview',
      async handler(request) {
        const { actor, tenantId } = requests.require()
        const selectedTenant = actor?.kind === 'user' ? tenantId : null
        const scriptAuthorized = selectedTenant !== null && await adminSpa.canRunTenantScripts?.(request) === true
        if (scriptAuthorized) request.allowAdminWasm?.()
        return adminSpa.render(request, selectedTenant, scriptAuthorized)
      },
    })
    router.get('/admin', context => {
      context.env.telemetryRoute = { path: '/admin', operationId: 'redirectAdmin' }
      return new Response(null, { status: 308, headers: {
        Location: `/admin/${new URL(context.req.raw.url).search}`, 'Cache-Control': 'no-store',
      } })
    })
    router.get('/admin/*', context => {
      context.env.telemetryRoute = { path: '/admin/{path}', operationId: 'serveAdmin' }
      return adminSpa.asset(context.req.raw) ?? render(context)
    })
  }
  return {
    async fetch(request, peerAddress) {
      const finish = telemetry?.start(request.method)
      const requestId = newId('req')
      const cspNonce = randomBytes(16).toString('base64')
      const scope: RequestContext = {
        requestId, tenantId: null, actor: null, locale: 'en', now: new Date(),
        clientIp: resolveClientIp(peerAddress, request.headers.get('x-forwarded-for')),
        permissions: { tenant: new Set(), workspaces: new Map() },
      }
      const bindings: RequestBindings = { scope, cspNonce }
      const requestPath = new URL(request.url).pathname
      const finalize = (response: Response) => applyResponsePolicy(response, requestId, cspNonce, {
        noStore: bindings.authenticated === true || privateResponsePath(requestPath) || privateResponsePath(bindings.telemetryRoute?.path ?? ''),
        rateLimit: bindings.rateLimit, framePolicy: bindings.publishedFramePolicy, publishedWasm: bindings.documentWasm,
      })
      const response = await requests.run(scope, async () => {
        try {
          const routed = await security.customDomains?.(request, peerAddress)
          if (routed instanceof Response) return finalize(routed)
          if (routed?.customDomain) bindings.customDomain = routed.customDomain
          return finalize(await router.fetch(routed?.request ?? request, bindings))
        } catch (error) {
          bindings.handledException = true
          return finalize(problemResponse(error, requestId))
        }
      })
      if (failureLogger) {
        const { status } = response
        const operationId = bindings.telemetryRoute?.operationId ?? null
        const warning = rejectionWarning(status)
        try {
          if (warning && operationId) failureLogger.warn({ requestId, operationId, status }, warning)
          if (status >= 500 && bindings.handledException) failureLogger.error({ requestId, operationId, status }, 'HTTP request failed')
        } catch {
          // A diagnostic sink failure must leave the HTTP response intact.
        }
      }
      finish?.(response.status, bindings.telemetryRoute)
      return response
    },
  }
}
