import { v } from '@oxog/vld'
import { defineServer } from '@wrongform/plugin-sdk'
import type { McpRequestServices, McpTransport } from '@wrongform/plugin-sdk'

const current = '2026-07-28'
const legacy = ['2025-11-25', '2025-06-18', '2025-03-26']
const versions = [current, ...legacy]
const serverInfo = { name: 'wrongform', title: 'WrongForm', version: '0.1.0' }
const capabilities = { tools: {} }
const privateUncached = { ttlMs: 0, cacheScope: 'private' }
const transportHeaders = { 'Cache-Control': 'no-store' }

const paramsSchema = v.object({
  _meta: v.object({ 'io.modelcontextprotocol/protocolVersion': v.string().max(64).exactOptional() }).exactOptional(),
  name: v.string().max(128).exactOptional(), uri: v.string().max(4096).exactOptional(),
  protocolVersion: v.string().max(64).exactOptional(), arguments: v.unknown().exactOptional(),
})
const envelope = v.strictObject({
  jsonrpc: v.literal('2.0'),
  id: v.union([v.string().max(256), v.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)]).exactOptional(),
  method: v.string().min(1).max(128),
  params: paramsSchema.exactOptional(),
})
const listFormsArguments = v.strictObject({
  limit: v.number().int().min(1).max(100).exactOptional(),
  cursor: v.string().max(160).regex(/^[A-Za-z0-9_-]+$/u).exactOptional(),
})
const listFormsTool = {
  name: 'list_forms', description: 'List forms the organization API key can read.',
  inputSchema: listFormsArguments.toJSONSchema(), annotations: { readOnlyHint: true },
}

type RpcId = v.infer<typeof envelope>['id'] | null
const metadata = { 'io.modelcontextprotocol/serverInfo': serverInfo }

function fault(id: RpcId, code: number, message: string, status: number, data?: unknown): Response {
  return Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined && { data }) } },
    { status, headers: transportHeaders })
}

function resolveResult(id: RpcId, result: Record<string, unknown>, modern: boolean): Response {
  return Response.json({ jsonrpc: '2.0', id, result: modern ? { ...result, resultType: 'complete', _meta: metadata } : result },
    { headers: transportHeaders })
}

function decodedName(header: string | null): string | null {
  const match = header && /^=\?base64\?([A-Za-z0-9+/]+={0,2})\?=$/u.exec(header)
  if (!match?.[1]) return header
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(match[1]), value => value.charCodeAt(0))) }
  catch { return null }
}

function acceptsJsonAndEvents(accept: string): boolean {
  const media = accept.toLowerCase().split(',').flatMap(entry => {
    const [format, ...parameters] = entry.split(';').map(value => value.trim())
    const weight = parameters.find(value => value.startsWith('q='))?.slice(2)
    return format && (weight === undefined || (Number(weight) > 0 && Number(weight) <= 1)) ? [format] : []
  })
  return media.includes('application/json') && media.includes('text/event-stream')
}

async function callTool(params: v.infer<typeof paramsSchema> | undefined, services: McpRequestServices, id: RpcId, modern: boolean) {
  if (params?.name !== listFormsTool.name || !services.listForms) return fault(id, -32602, 'Unknown tool', 200)
  const input = listFormsArguments.safeParse(params.arguments === undefined ? {} : params.arguments)
  if (!input.success) return fault(id, -32602, 'Invalid list_forms arguments', 200)
  const { limit, cursor } = input.data
  const result = await services.listForms({ ...(limit !== undefined && { limit }), ...(cursor !== undefined && { cursor }) })
  if ('error' in result) {
    const text = result.error === 'invalidCursor' ? 'Invalid form pagination cursor' : 'Form read access is required'
    return resolveResult(id, { content: [{ type: 'text', text }], isError: true }, modern)
  }
  return resolveResult(id, { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }, modern)
}

export const handleMcp: McpTransport = async (headers, services) => {
  if (!acceptsJsonAndEvents(headers.get('accept') ?? '')) {
    return fault(null, -32600, 'Accept must include application/json and text/event-stream', 406)
  }
  const input = await services.readPayload()
  if (!input.ok) return fault(null, -32700, 'Parse error', 400)
  const request = envelope.safeParse(input.value).data
  if (!request) return fault(null, -32600, 'Invalid request', 400)

  const { id, method, params } = request
  const bodyVersion = params?._meta?.['io.modelcontextprotocol/protocolVersion']
  const headerVersion = headers.get('mcp-protocol-version')
  const modern = bodyVersion !== undefined || (headerVersion !== null && !legacy.includes(headerVersion))
  if (modern) {
    if (headerVersion === null || bodyVersion !== headerVersion || headers.get('mcp-method') !== method) {
      return fault(id, -32020, 'Request headers do not match the message', 400)
    }
    const name = method === 'resources/read' ? params?.uri : params?.name
    if (['tools/call', 'resources/read', 'prompts/get'].includes(method) && (!name || decodedName(headers.get('mcp-name')) !== name)) {
      return fault(id, -32020, 'Request headers do not match the message', 400)
    }
    if (headerVersion !== current) {
      return fault(id, -32022, 'Unsupported protocol version', 400, { supported: versions, requested: headerVersion })
    }
  }
  if (id === undefined) {
    if (!modern && ['notifications/initialized', 'notifications/cancelled'].includes(method)) {
      return new Response(null, { status: 202, headers: transportHeaders })
    }
    return fault(null, -32600, 'Invalid notification', 400)
  }
  switch (method) {
    case 'initialize':
      if (modern) break
      if (!params?.protocolVersion) return fault(id, -32602, 'Missing protocol version', 200)
      return resolveResult(id, { serverInfo, capabilities,
        protocolVersion: legacy.includes(params.protocolVersion) ? params.protocolVersion : legacy[0] }, false)
    case 'server/discover':
      if (modern) return resolveResult(id, { supportedVersions: versions, capabilities, ...privateUncached }, true)
      break
    case 'ping':
      if (!modern) return resolveResult(id, {}, false)
      break
    case 'tools/list':
      return resolveResult(id, { tools: services.listForms ? [listFormsTool] : [], ...(modern && privateUncached) }, modern)
    case 'tools/call':
      return callTool(params, services, id, modern)
  }
  return fault(id, -32601, 'Method not found', modern ? 404 : 200)
}

export default defineServer(ctx => { ctx.services.provide<McpTransport>('mcp.streamable-http', handleMcp) })
