import { expect, test, vi } from 'vitest'
import { handleMcp } from './server.js'

const accept = 'application/json, text/event-stream'
const modern = {
  accept, 'mcp-method': 'tools/call', 'mcp-name': 'list_forms', 'mcp-protocol-version': '2026-07-28',
}
const call = {
  jsonrpc: '2.0', id: 1, method: 'tools/call',
  params: { name: 'list_forms', _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }, arguments: { limit: 3 } },
}

test('calls a scoped tool with modern transport metadata and returns structured content', async () => {
  const page = { items: [], nextCursor: null }
  const listForms = vi.fn(async () => page)
  const response = await handleMcp(new Headers({ ...modern, 'mcp-name': '=?base64?bGlzdF9mb3Jtcw==?=' }), {
    readPayload: async () => ({ ok: true, value: call }), listForms,
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toMatchObject({
    id: 1, result: { structuredContent: page, resultType: 'complete', _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'wrongform' } } },
  })
  expect(listForms).toHaveBeenCalledExactlyOnceWith({ limit: 3 })
  const catalogue = await handleMcp(new Headers({ accept, 'mcp-method': 'tools/list', 'mcp-protocol-version': '2026-07-28' }), {
    readPayload: async () => ({ ok: true, value: { ...call, method: 'tools/list', params: { _meta: call.params._meta } } }),
    listForms,
  })
  expect(await catalogue.json()).toMatchObject({
    result: { resultType: 'complete', ttlMs: 0, cacheScope: 'private', tools: [{ name: 'list_forms' }] },
  })
})

test('rejects mismatched headers, invalid tool arguments and unsupported protocol before dispatch', async () => {
  const listForms = vi.fn(async () => ({ items: [], nextCursor: null }))
  const dispatch = (headers: Record<string, string>, value: unknown) =>
    handleMcp(new Headers(headers), { readPayload: async () => ({ ok: true, value }), listForms })

  const mismatch = await dispatch({ ...modern, 'mcp-name': 'another_tool' }, call)
  expect(mismatch.status).toBe(400)
  expect(await mismatch.json()).toMatchObject({ error: { code: -32020 } })
  expect(await (await dispatch(modern, { ...call, params: { ...call.params, arguments: { limit: 101 } } })).json())
    .toMatchObject({ error: { code: -32602 } })
  const unknownVersion = '2029-01-01'
  const unsupported = await dispatch({ ...modern, 'mcp-protocol-version': unknownVersion }, { ...call, params: {
    ...call.params, _meta: { 'io.modelcontextprotocol/protocolVersion': unknownVersion },
  } })
  expect(unsupported.status).toBe(400)
  expect(await unsupported.json()).toMatchObject({ error: { code: -32022, data: { requested: unknownVersion } } })
  expect(listForms).not.toHaveBeenCalled()
})

test('negotiates the legacy version and separates notification acceptance from errors', async () => {
  const dispatch = (value: unknown) =>
    handleMcp(new Headers({ accept }), { readPayload: async () => ({ ok: true, value }) })
  expect(await (await dispatch({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json())
    .toMatchObject({ id: 'init', result: { protocolVersion: '2025-06-18' } })
  const notification = await dispatch({ jsonrpc: '2.0', method: 'notifications/initialized' })
  expect(notification.status).toBe(202)
  expect(await notification.text()).toBe('')
  expect((await dispatch([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }])).status).toBe(400)
  const broken = await handleMcp(new Headers({ accept }), { readPayload: async () => ({ ok: false }) })
  expect(await broken.json()).toMatchObject({ error: { code: -32700 } })
})

test('advertises valid JSON Schema 2020-12 tuples in response query tools', async () => {
  const response = await handleMcp(new Headers({ accept }), {
    readPayload: async () => ({ ok: true, value: { ...call, method: 'tools/list', params: {} } }),
    querySubmissions: async () => ({ items: [], fields: [], nextCursor: null }),
    aggregateSubmissions: async () => ({ rows: [], suppressed: false }),
  })
  const catalogue = await response.text()
  for (const name of ['query_submissions', 'aggregate_submissions']) expect(catalogue).toContain(name)
  expect(catalogue).not.toContain('"items":[')
  expect(catalogue.match(/"prefixItems":/gu)).toHaveLength(2)
  expect(catalogue).toContain('"minItems":2,"maxItems":2')
})

test('queues an export only with an exact form, format and replay key', async () => {
  const exportSubmissions = vi.fn(async () => ({ id: 'exp_fixture', status: 'queued' as const }))
  const input = { formId: 'frm_' + '0'.repeat(26), format: 'csv', idempotencyKey: 'weekly' }
  const send = async (value: object, services: object = { exportSubmissions }) => (await handleMcp(new Headers({ accept }), {
    readPayload: async () => ({ ok: true, value: { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'export_submissions', arguments: value } } }), ...services,
  })).json()
  expect(await send(input)).toMatchObject({ result: { structuredContent: { id: 'exp_fixture', status: 'queued' } } })
  expect(exportSubmissions).toHaveBeenCalledExactlyOnceWith(input)
  for (const value of [{ ...input, format: 'pdf' }, { ...input, filter: {} }, { formId: input.formId, format: 'csv' }]) {
    expect(await send(value)).toMatchObject({ error: { code: -32602, message: 'Invalid export_submissions arguments' } })
  }
  expect(await send(input, {})).toMatchObject({ error: { message: 'Unknown tool' } })
  expect(exportSubmissions).toHaveBeenCalledOnce()
})
