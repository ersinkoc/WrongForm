import type { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { HttpRequest, HttpRoute } from './route.js'

export function jsonResponse(value: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(value, { status, ...(headers && { headers }) })
}

async function readJson<Body>(request: Request, schema: v.Schema<Body, unknown, unknown>): Promise<Body> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (!mediaType || !/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)$/.test(mediaType)) {
    throw new WfError('http.unsupported_media_type', 'Expected an application/json request')
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    throw new WfError('http.invalid_json', 'The JSON request body is malformed')
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new WfError('validation.failed', 'The request body failed validation', { issues: parsed.error.issues })
  return parsed.data
}

export function jsonBodyRoute<Body>(
  { body, ...route }: Omit<HttpRoute, 'handler' | 'requestBody'> & { readonly body: v.Schema<Body, unknown, unknown> },
  handler: (event: HttpRequest, body: Body) => Response | Promise<Response>,
): HttpRoute {
  return { ...route, requestBody: body, handler: async event => handler(event, await readJson(event.request, body)) }
}
