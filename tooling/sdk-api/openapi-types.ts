import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { v } from '@oxog/vld'
import { property, schemaTypeRenderer, sortedEntries, typeBlock } from './schema-types.ts'

const record = v.record(v.string(), v.unknown())
const schemaEntry = v.object({ schema: v.unknown() })
const mediaEntry = v.object({ schema: v.unknown().exactOptional() })
const parameter = v.object({
  name: v.string().min(1), in: v.enum(['path', 'query', 'header', 'cookie']),
  required: v.boolean().optional(), schema: v.unknown(),
})
const parameters = v.array(parameter).optional()
const operation = v.object({
  operationId: v.string().min(1), parameters, responses: record,
  requestBody: v.object({ required: v.boolean().optional(), content: record }).optional(),
})
const response = v.object({ headers: record.optional(), content: record.optional() })
const openApi = v.object({
  openapi: v.string().regex(/^3\.1\.\d+$/u), paths: record,
  components: v.object({ schemas: record.optional() }).optional(),
})
const methods = new Set(['delete', 'get', 'head', 'options', 'patch', 'post', 'put', 'trace'])

type Parameter = v.infer<typeof parameter>
type RenderSchema = ReturnType<typeof schemaTypeRenderer>['render']
interface ParameterLocation {
  readonly parameter: Parameter
  readonly path: readonly string[]
}

function renderParameters(
  inherited: readonly Parameter[], own: readonly Parameter[], path: readonly string[], render: RenderSchema,
): string {
  const groups = new Map<Parameter['in'], Map<string, ParameterLocation>>()
  function collect(items: readonly Parameter[], scope: readonly string[]) {
    items.forEach((value, index) => {
      const entries = groups.get(value.in) ?? new Map<string, ParameterLocation>()
      const key = value.in === 'header' ? value.name.toLowerCase() : value.name
      entries.set(key, { parameter: value, path: [...scope, 'parameters', String(index), 'schema'] })
      groups.set(value.in, entries)
    })
  }
  collect(inherited, path.slice(0, -1))
  collect(own, path)
  return typeBlock(sortedEntries(Object.fromEntries(groups)).map(([location, entries]) => {
    return property(location, typeBlock(sortedEntries(Object.fromEntries(entries)).map(([, item]) => property(
      item.parameter.name, render(item.parameter.schema, item.path), location !== 'path' && item.parameter.required !== true,
    ))))
  }))
}

function renderContent(content: Readonly<Record<string, unknown>>, path: readonly string[], render: RenderSchema): string {
  return typeBlock(sortedEntries(content).map(([media, value]) => {
    const { schema } = mediaEntry.parse(value)
    const type = schema === undefined && media.toLowerCase() === 'application/octet-stream'
      ? 'Blob' : render(schema, [...path, 'content', media, 'schema'])
    return property(media, type)
  }))
}

function renderResponse(value: unknown, path: readonly string[], render: RenderSchema): string {
  const { headers, content } = response.parse(value)
  const fields: string[] = []
  if (headers) {
    fields.push(property('headers', typeBlock(sortedEntries(headers).map(([name, value]) => property(
      name, render(schemaEntry.parse(value).schema, [...path, 'headers', name, 'schema']),
    )))))
  }
  if (content) fields.push(property('content', renderContent(content, path, render)))
  return typeBlock(fields)
}

export function generateOpenApiTypes(input: unknown): string {
  const document = openApi.parse(input)
  const { render, declarations } = schemaTypeRenderer(input)
  const paths: string[] = []
  const operations = new Map<string, string>()
  for (const [route, pathItem] of sortedEntries(document.paths)) {
    const path = ['paths', route]
    const values = record.parse(pathItem)
    const inherited = parameters.parse(values.parameters) ?? []
    const routeMethods: string[] = []
    for (const [method, value] of sortedEntries(values)) {
      if (!methods.has(method)) continue
      const { operationId, parameters, requestBody, responses } = operation.parse(value)
      if (operations.has(operationId)) throw new TypeError(`Repeated operation ID ${operationId}`)
      const operationPath = [...path, method]
      const fields = [
        property('method', JSON.stringify(method)),
        property('path', JSON.stringify(route)),
        property('parameters', renderParameters(inherited, parameters ?? [], operationPath, render)),
      ]
      if (requestBody) {
        const body = renderContent(requestBody.content, [...operationPath, 'requestBody'], render)
        fields.push(property('requestBody', typeBlock([property('content', body)]), requestBody.required !== true))
      }
      fields.push(property('responses', typeBlock(sortedEntries(responses).map(([status, value]) => property(
        status, renderResponse(value, [...operationPath, 'responses', status], render),
      )))))
      operations.set(operationId, typeBlock(fields))
      routeMethods.push(property(method, `OpenApiOperations[${JSON.stringify(operationId)}]`))
    }
    if (routeMethods.length > 0) paths.push(property(route, typeBlock(routeMethods)))
  }
  const components = sortedEntries(document.components?.schemas ?? {}).map(([name, value]) =>
    property(name, render(value, ['components', 'schemas', name])),
  )
  const operationTypes = sortedEntries(Object.fromEntries(operations)).map(([id, type]) => property(id, type))
  return [
    '// Generated by pnpm sdk:types. Edit the OpenAPI contract to change this file.',
    ...declarations(),
    `export type OpenApiOperations = ${typeBlock(operationTypes)};`,
    `export type OpenApiPaths = ${typeBlock(paths)};`,
    `export type OpenApiComponents = ${typeBlock(components)};`,
    '',
  ].join('\n\n')
}

if (import.meta.main) {
  const [input, output, ...rest] = process.argv.slice(2)
  try {
    if (!input || !output || rest.length > 0 || resolve(input) === resolve(output)) {
      throw new TypeError('Usage: pnpm sdk:types <openapi.json> <output.d.ts>')
    }
    const document: unknown = JSON.parse(await readFile(input, 'utf8'))
    await writeFile(output, generateOpenApiTypes(document))
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  }
}
