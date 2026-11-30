import { newId, toProblem, WfError } from '@wrongform/kernel'
import { Hono } from 'hono'
import { routePath } from './route.js'
import type { HttpParameter, HttpRoute } from './route.js'

type ServerEnvironment = { Bindings: { readonly requestId: string } }

function problemResponse(error: unknown, requestId: string): Response {
  const problem = toProblem(error, requestId)
  return Response.json(problem, {
    status: problem.status,
    headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store', 'X-Request-ID': requestId },
  })
}

function readParameter(request: Request, url: URL, params: Record<string, string>, parameter: HttpParameter) {
  switch (parameter.in) {
    case 'path': return params[parameter.name]
    case 'query': return url.searchParams.get(parameter.name) ?? undefined
    case 'header': return request.headers.get(parameter.name) ?? undefined
  }
}

function validateParameters(request: Request, params: Record<string, string>, parameters: readonly HttpParameter[]) {
  const url = new URL(request.url)
  for (const parameter of parameters) {
    const value = readParameter(request, url, params, parameter)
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

export interface HttpApp {
  fetch(request: Request): Promise<Response>
}

export function createHttpAdapter(routes: readonly HttpRoute[]): HttpApp {
  const router = new Hono<ServerEnvironment>()
  router.use('*', async (context, next) => {
    await next()
    context.header('X-Request-ID', context.env.requestId)
  })
  router.notFound(context => problemResponse(new WfError('http.not_found', 'The requested route was not found'), context.env.requestId))
  router.onError((error, context) => problemResponse(error, context.env.requestId))

  for (const route of routes) {
    router.on(route.method.toUpperCase(), routePath(route), context => {
      const request = context.req.raw
      const params = context.req.param()
      if (route.parameters?.length) validateParameters(request, params, route.parameters)
      return route.handler({ request, params, requestId: context.env.requestId })
    })
  }
  return {
    async fetch(request) {
      const requestId = newId('req')
      try {
        return await router.fetch(request, { requestId })
      } catch (error) {
        return problemResponse(error, requestId)
      }
    },
  }
}
