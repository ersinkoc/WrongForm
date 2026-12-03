import { problemDetailsSchema } from '@wrongform/kernel'
import { openApiVersion } from './api/schemas/system.js'
import type { HttpMethod, HttpRoute, JsonSchemaSource } from './http/route.js'

const schemaMaps = new Set(['$defs', 'properties', 'patternProperties', 'dependentSchemas'])
const schemaLists = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
const nestedSchemas = new Set([
  'additionalProperties', 'contains', 'else', 'if', 'items', 'not', 'propertyNames', 'then',
  'unevaluatedItems', 'unevaluatedProperties',
])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rebaseDefinitions(schema: unknown, pointer: string): unknown {
  if (!isObject(schema) || typeof schema.$id === 'string') return schema
  const result = { ...schema }
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/$defs/')) {
    result.$ref = pointer + schema.$ref.slice(1)
  }
  for (const [key, value] of Object.entries(schema)) {
    if (schemaMaps.has(key) && isObject(value)) {
      result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, rebaseDefinitions(child, pointer)]))
    } else if (schemaLists.has(key) && Array.isArray(value)) {
      result[key] = value.map(child => rebaseDefinitions(child, pointer))
    } else if (nestedSchemas.has(key)) {
      result[key] = rebaseDefinitions(value, pointer)
    }
  }
  return result
}

function embeddedSchema(source: JsonSchemaSource, path: readonly string[]) {
  const schema = source.toJSONSchema()
  if (!isObject(schema) || !isObject(schema.$defs)) return schema
  const pointer = '#/' + path.map(segment => encodeURIComponent(segment.replaceAll('~', '~0').replaceAll('/', '~1'))).join('/')
  return rebaseDefinitions(schema, pointer)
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
          ...(schema && { content: responseContent(schema, responsePath, contentType) }),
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
