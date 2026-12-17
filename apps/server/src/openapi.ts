import { normalizeJsonSchema, problemDetailsSchema } from '@wrongform/kernel'
import { openApiVersion } from './api/schemas/system.js'
import type { HttpMethod, HttpRoute, JsonSchemaSource } from './http/route.js'

function embeddedSchema(source: JsonSchemaSource, path: readonly string[]) {
  return normalizeJsonSchema(source.toJSONSchema(), path)
}

function responseContent(schema: JsonSchemaSource, path: readonly string[], mediaType = 'application/json') {
  return { [mediaType]: { schema: embeddedSchema(schema, [...path, 'content', mediaType, 'schema']) } }
}

function operation(route: HttpRoute) {
  const { operationId, summary, parameters, requestBody } = route
  const path = ['paths', route.path, route.method]
  return {
    operationId,
    summary,
    'x-wrongform-authentication': route.authentication ?? 'none',
    ...(parameters?.length && {
      parameters: parameters.map(({ schema, ...parameter }, index) => ({
        ...parameter, schema: embeddedSchema(schema, [...path, 'parameters', String(index), 'schema']),
      })),
    }),
    ...(requestBody && { requestBody: { required: true, content: responseContent(requestBody, [...path, 'requestBody']) } }),
    responses: {
      ...Object.fromEntries(Object.entries(route.responses).map(([status, { description, contentType, schema, headers }]) => {
        const responsePath = [...path, 'responses', status]
        return [status, {
          description,
          ...(schema ? { content: responseContent(schema, responsePath, contentType) } : contentType && { content: { [contentType]: {} } }),
          ...(headers && { headers: Object.fromEntries(Object.entries(headers).map(([name, header]) => [
            name, { schema: embeddedSchema(header, [...responsePath, 'headers', name, 'schema']) },
          ])) }),
        }]
      })),
      default: {
        description: 'Problem details',
        content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } } },
      },
    },
  }
}

export function createOpenApiDocument(version: string, routes: readonly HttpRoute[]) {
  const paths = new Map<string, Partial<Record<HttpMethod, ReturnType<typeof operation>>>>()
  const templates = new Map<string, string>()
  const operationIds = new Set<string>()
  for (const route of routes) {
    if (operationIds.has(route.operationId)) throw new TypeError(`Repeated operation ID ${route.operationId}`)
    operationIds.add(route.operationId)
    const template = route.path.replace(/\{[^{}]+\}/g, '{}')
    const existing = templates.get(template)
    if (existing && existing !== route.path) throw new TypeError(`Conflicting route template ${route.path}`)
    templates.set(template, route.path)
    const methods = paths.get(route.path) ?? {}
    if (methods[route.method]) throw new TypeError(`Repeated HTTP route ${route.method} ${route.path}`)
    methods[route.method] = operation(route)
    paths.set(route.path, methods)
  }
  return {
    openapi: openApiVersion,
    info: { title: 'WrongForm API', version },
    paths: Object.fromEntries(paths),
    components: { schemas: { ProblemDetails: embeddedSchema(problemDetailsSchema, ['components', 'schemas', 'ProblemDetails']) } },
  }
}
