import { v } from '@oxog/vld'

const record = v.record(v.string(), v.unknown())
const content = v.record(v.string(), v.object({ schema: v.unknown().exactOptional() }))
const parameters = v.array(v.object({
  name: v.string().min(1), in: v.enum(['path', 'query', 'header', 'cookie']),
  required: v.boolean().exactOptional(), schema: v.unknown(),
})).exactOptional()
const contract = v.object({ openapi: v.string().regex(/^3\.1\.\d+$/u), info: v.object({ version: v.string() }), paths: record })
const pathItem = v.object({ parameters })
const operation = v.object({
  operationId: v.string().regex(/^[A-Za-z][A-Za-z0-9._-]*$/u), summary: v.string(),
  'x-wrongform-authentication': v.enum(['none', 'optional', 'required', 'platform']).exactOptional(),
  parameters,
  requestBody: v.object({ content, required: v.boolean().exactOptional() }).exactOptional(),
  responses: v.record(v.string(), v.object({ description: v.string(), headers: record.exactOptional(), content: content.exactOptional() })),
})
const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'] as const

export function parseHttpReference(input: unknown) {
  const { openapi, info, paths } = contract.parse(input)
  const seen = new Set<string>()
  const operations = Object.entries(paths).flatMap(([path, value]) => {
    if (!path.startsWith('/')) throw new Error(`Invalid OpenAPI path ${path}`)
    const raw = record.parse(value)
    const shared = pathItem.parse(raw).parameters ?? []
    return methods.flatMap(method => {
      if (!Object.hasOwn(raw, method)) return []
      const { operationId: id, summary, parameters: local, requestBody, responses, 'x-wrongform-authentication': authentication = 'none' } = operation.parse(raw[method])
      if (seen.has(id)) throw new Error(`Repeated OpenAPI operation ID ${id}`)
      seen.add(id)
      const members = new Map([...shared, ...(local ?? [])].map(parameter => [`${parameter.in}:${parameter.name}`, parameter]))
      return [{ id, method: method.toUpperCase(), path, summary, authentication, parameters: [...members.values()], requestBody, responses }]
    })
  })
  if (!operations.length) throw new Error('The OpenAPI document has no HTTP operations')
  return { openapi, version: info.version, operations }
}

export type HttpReferenceData = ReturnType<typeof parseHttpReference>
export type HttpOperation = HttpReferenceData['operations'][number]

export function filterOperations(operations: readonly HttpOperation[], search: string) {
  const query = search.trim().toLowerCase()
  const exact = operations.find(({ id }) => id.toLowerCase() === query)
  if (exact) return [exact]
  if (!query) return operations
  const terms = query.split(/\s+/u)
  return operations.filter(({ method, path, summary, id }) => {
    const searchable = `${method} ${path} ${summary} ${id}`.toLowerCase()
    return terms.every(term => searchable.includes(term))
  })
}
