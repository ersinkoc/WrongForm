import { createCheckRunner } from '@oxog/health'
import type { CheckConfig } from '@oxog/health'
import type { HookLogger, RateLimiter } from '@wrongform/kernel'
import { livenessSchema, notReadySchema, openApiDocumentSchema, platformHealthSchema, readinessSchema } from '../api/schemas/system.js'
import { createOpenApiDocument } from '../openapi.js'
import type { HttpTelemetry } from '../telemetry/http-telemetry.js'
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
  readonly telemetry?: HttpTelemetry
  readonly failureLogger?: HookLogger
}

const noStore = { 'Cache-Control': 'no-store' } as const

type DependencyStatus = 'ready' | 'not_ready'
type ReadinessSnapshot = Readonly<Record<keyof HttpAppOptions['readiness'], DependencyStatus>>

function checkReadiness(readiness: HttpAppOptions['readiness']): () => Promise<ReadinessSnapshot> {
  const runner = createCheckRunner()
  const checks = new Map<string, CheckConfig>(Object.entries(readiness).map(([name, handler]) => [
    name, { handler, timeout: 2000, retries: 0 },
  ]))
  let pending: Promise<ReadinessSnapshot> | undefined
  return () => {
    pending ??= runner.runAll(checks, { parallel: true })
      .then(results => {
        const status = (key: keyof ReadinessSnapshot): DependencyStatus => results.get(key)?.result.status === 'healthy' ? 'ready' : 'not_ready'
        return { postgres: status('postgres'), migrations: status('migrations'), criticalPlugins: status('criticalPlugins') }
      }, (): ReadinessSnapshot => ({ postgres: 'not_ready', migrations: 'not_ready', criticalPlugins: 'not_ready' }))
      .finally(() => { pending = undefined })
    return pending
  }
}

export function createHttpApp(options: HttpAppOptions): HttpApp {
  const readiness = checkReadiness(options.readiness)
  const health = async () => {
    const checks = await readiness()
    const status = Object.values(checks).every(value => value === 'ready') ? 'ready' : 'not_ready'
    return { status, checks } as const
  }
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
        const { status } = await health()
        return jsonResponse({ status }, status === 'ready' ? 200 : 503, noStore)
      },
    },
    {
      method: 'get', path: '/api/platform/v1/health', operationId: 'getPlatformHealth', summary: 'Read detailed platform readiness',
      authentication: 'platform', responses: {
        200: { description: 'Platform dependencies are ready', schema: platformHealthSchema },
        503: { description: 'A platform dependency is unavailable', schema: platformHealthSchema },
      },
      async handler() {
        const snapshot = await health()
        return jsonResponse(snapshot, snapshot.status === 'ready' ? 200 : 503, noStore)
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
