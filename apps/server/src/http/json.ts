import type { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { HttpRequest, HttpRoute } from './route.js'

export function jsonResponse(value: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(value, { status, ...(headers && { headers }) })
}

export async function readLimitedText(request: Request, maxBytes: number, decoder = new TextDecoder()): Promise<string> {
  const reader = request.body?.getReader()
  let bytes = 0
  let text = ''
  if (reader) {
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) break
        bytes += chunk.value.byteLength
        if (bytes > maxBytes) {
          throw new WfError('http.body_too_large', 'The request body is too large')
        }
        text += decoder.decode(chunk.value, { stream: true })
      }
    } catch (error) {
      void reader.cancel().catch(() => {})
      throw error
    } finally { reader.releaseLock() }
  }
  return text + decoder.decode()
}

export async function readJsonPayload(request: Request, maxBytes?: number): Promise<unknown> {
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (!mediaType || !/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)$/.test(mediaType)) {
    throw new WfError('http.unsupported_media_type', 'Expected an application/json request')
  }
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    return JSON.parse(await readLimitedText(request, maxBytes ?? Infinity, decoder))
  } catch (error) {
    if (error instanceof WfError) throw error
    throw new WfError('http.invalid_json', 'The JSON request body is malformed')
  }
}

async function readJson<Body>(request: Request, schema: v.Schema<Body, unknown, unknown>, maxBytes?: number): Promise<Body> {
  const body = await readJsonPayload(request, maxBytes)
  const parsed = schema.safeParse(body)
  if (!parsed.success) throw new WfError('validation.failed', 'The request body failed validation', { issues: parsed.error.issues })
  return parsed.data
}

export function jsonBodyRoute<Body>(
  { body, maxBodyBytes, ...route }: Omit<HttpRoute, 'handler' | 'requestBody'> & {
    readonly body: v.Schema<Body, unknown, unknown>
    readonly maxBodyBytes?: number
  },
  handler: (event: HttpRequest, body: Body) => Response | Promise<Response>,
): HttpRoute {
  return { ...route, requestBody: body, handler: async event => handler(event, await readJson(event.request, body, maxBodyBytes)) }
}
