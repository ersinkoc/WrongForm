import { createCheckRunner } from '@oxog/health'
import type { CheckConfig } from '@oxog/health'
import type { RateLimiter } from '@wrongform/kernel'
import { livenessSchema, notReadySchema, openApiDocumentSchema, readinessSchema } from '../api/schemas/system.js'
import { createOpenApiDocument } from '../openapi.js'
import { createHttpAdapter } from './adapter.js'
import type { HttpApp } from './adapter.js'
import type { AdminSpa } from './admin-spa.js'
import { jsonResponse } from './json.js'
import type { PluginRouteHost } from './plugin-routes.js'
import type { HttpRoute } from './route.js'
import type { HttpSecurityOptions } from './security.js'

type ReadinessCheck = () => boolean | Promise<boolean>

export interface HttpAppOptions {
  readonly version: string
  readonly readiness: {
    readonly postgres: ReadinessCheck
    readonly migrations: ReadinessCheck
    readonly criticalPlugins: ReadinessCheck
  }
  readonly routes?: readonly HttpRoute[]
  readonly security?: HttpSecurityOptions
  readonly rateLimiter?: Pick<RateLimiter, 'consume'>
  readonly adminSpa?: AdminSpa
  readonly pluginRoutes?: PluginRouteHost
}

const noStore = { 'Cache-Control': 'no-store' } as const

function checkReadiness(readiness: HttpAppOptions['readiness']): () => Promise<boolean> {
  const runner = createCheckRunner()
  const checks = new Map<string, CheckConfig>(Object.entries(readiness).map(([name, handler]) => [
    name, { handler, timeout: 2000, retries: 0 },
  ]))
  let pending: Promise<boolean> | undefined
  return () => {
    pending ??= runner.runAll(checks, { parallel: true })
      .then(results => results.size === checks.size && [...results.values()].every(({ result }) => result.status === 'healthy'), () => false)
      .finally(() => { pending = undefined })
    return pending
  }
}

export function createHttpApp(options: HttpAppOptions): HttpApp {
  const isReady = checkReadiness(options.readiness)
  const routes: readonly HttpRoute[] = [
    {
      method: 'get', path: '/healthz', operationId: 'getLiveness', summary: 'Get process liveness',
      responses: { 200: { description: 'The process is responding', schema: livenessSchema } },
      handler: () => jsonResponse({ status: 'ok' }, 200, noStore),
    },
    {
      method: 'get', path: '/readyz', operationId: 'getReadiness', summary: 'Get service readiness',
      responses: {
        200: { description: 'Required dependencies are ready', schema: readinessSchema },
        503: { description: 'A required dependency is unavailable', schema: notReadySchema },
      },
      handler: async () => {
        const ready = await isReady()
        return ready ? jsonResponse({ status: 'ready' }, 200, noStore) : jsonResponse({ status: 'not_ready' }, 503, noStore)
      },
    },
    {
      method: 'get', path: '/api/v1/openapi.json', operationId: 'getOpenApi', summary: 'Get the OpenAPI document',
      responses: { 200: { description: 'The OpenAPI document for this application', schema: openApiDocumentSchema } },
      handler: () => jsonResponse(openApi, 200, noStore),
    },
    ...(options.routes ?? []),
  ]
  const openApi = createOpenApiDocument(options.version, routes)
  return createHttpAdapter(routes, options)
}
