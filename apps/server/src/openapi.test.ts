import { v } from '@oxog/vld'
import { createSavedViewSchema } from '@wrongform/builder-core/query'
import { describe, expect, it, vi } from 'vitest'
import { createOpenApiDocument } from './openapi.js'
import type { HttpRoute } from './http/route.js'

const route: HttpRoute = {
  path: '/api/v1/forms/{id}/views', method: 'post', operationId: 'saveView', summary: 'Save a view',
  requestBody: createSavedViewSchema,
  responses: { 201: { description: 'Created', schema: createSavedViewSchema } },
  handler: () => new Response(null, { status: 201 }),
}

function referenceTargets(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) =>
    key === '$ref' && typeof child === 'string' ? [child] : referenceTargets(child),
  )
}

function resolvePointer(document: unknown, ref: string): unknown {
  return decodeURIComponent(ref.slice(2)).split('/').reduce<unknown>((value, segment) => {
    if (typeof value !== 'object' || value === null) return undefined
    const key = segment.replaceAll('~1', '/').replaceAll('~0', '~')
    return Object.getOwnPropertyDescriptor(value, key)?.value
  }, document)
}

describe('OpenAPI schema generation', () => {
  it('binds embedded JSON values to their own schema', () => {
    const scoped = v.json()
    const scopedJson = { ...v.toJSONSchema(scoped), $id: 'https://example.test/json-value' }
    using schema = vi.spyOn(scoped, 'toJSONSchema').mockReturnValue(scopedJson)
    const document = createOpenApiDocument('1.0.0', [{
      ...route,
      requestBody: v.json(),
      responses: {
        200: { description: 'OK', schema: v.object({ nested: v.array(v.json()), 'a/b~c #%': v.json() }) },
        201: { description: 'Scoped', schema: scoped },
      },
    }])
    const operation = document.paths[route.path]?.post
    const root = operation?.requestBody?.content['application/json']?.schema
    const base = '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post'
    const rootPointer = `${base}/requestBody/content/application~1json/schema`
    const responsePointer = `${base}/responses/200/content/application~1json/schema`
    const nested = resolvePointer(document, responsePointer)
    const scopedResult = resolvePointer(document, `${base}/responses/201/content/application~1json/schema`)
    const arrayPointer = `${responsePointer}/properties/nested/items`
    const escapedPointer = `${responsePointer}/properties/a~1b~0c%20%23%25`
    expect(referenceTargets(root)).toEqual([rootPointer, rootPointer])
    expect(referenceTargets(nested)).toEqual([arrayPointer, arrayPointer, escapedPointer, escapedPointer])
    expect(resolvePointer(document, rootPointer)).toBe(root)
    for (const ref of [arrayPointer, escapedPointer]) {
      expect(resolvePointer(document, ref)).toMatchObject({ anyOf: expect.arrayContaining([{ type: 'null' }]) })
    }
    expect(scopedResult).toEqual(scopedJson)
    expect(schema).toHaveBeenCalledOnce()
  })

  it('resolves recursive definitions in embedded request and response schemas', () => {
    const document = createOpenApiDocument('1.0.0', [route])
    const references = referenceTargets(document)
    expect(references).toEqual(expect.arrayContaining([
      '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post/requestBody/content/application~1json/schema/$defs/__schema0',
      '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post/responses/201/content/application~1json/schema/$defs/__schema0',
    ]))
    for (const reference of references) expect(resolvePointer(document, reference)).toBeTypeOf('object')
    const savedView = '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post/requestBody/content/application~1json/schema'
    const range = resolvePointer(document, `${savedView}/$defs/__schema0/anyOf/0/anyOf/4/properties/value`)
    expect(range).toEqual({
      type: 'array', minItems: 2, maxItems: 2, items: false,
      prefixItems: Array.from({ length: 2 }, () => ({ anyOf: [{ type: 'string', maxLength: 4096 }, { type: 'number' }] })),
    })
  })
})
