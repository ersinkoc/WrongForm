import { createSavedViewSchema } from '@wrongform/builder-core/query'
import { describe, expect, it } from 'vitest'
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
  it('resolves recursive definitions in embedded request and response schemas', () => {
    const document = createOpenApiDocument('1.0.0', [route])
    const references = referenceTargets(document)
    expect(references).toEqual(expect.arrayContaining([
      '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post/requestBody/content/application~1json/schema/$defs/__schema0',
      '#/paths/~1api~1v1~1forms~1%7Bid%7D~1views/post/responses/201/content/application~1json/schema/$defs/__schema0',
    ]))
    for (const reference of references) expect(resolvePointer(document, reference)).toBeTypeOf('object')
  })
})
