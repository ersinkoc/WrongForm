import { Err, Ok } from '@oxog/vld'
import { expect, test, vi } from 'vitest'
import { createBuilderStore, createHttpBuilderTransport, draftRequestSchema } from '../index.js'
import type { BuilderTransport, Op, TransportFailure } from '../index.js'
import { draft, transaction } from '../ops/fixtures/draft.js'

const formId = 'frm_00000000000000000000000000'
const tenantId = 'tnt_00000000000000000000000000'
const endpoint = `/api/v1/forms/${formId}`
const printFlag: Op = { kind: 'form.set', path: ['print', 'showQr'], value: true }
const updateField: Op = { kind: 'node.set', nodeId: 'nd_01', path: ['sensitive'], value: true }
const signal = () => new AbortController().signal
const resyncError = () => Response.json({ code: 'conflict.resync_required' }, { status: 409 })

test('uses scoped SDK requests and validates draft, history and receipt response bodies', async () => {
  const schema = draft()
  const group = transaction('first', [printFlag])
  const sent = group.ops[0] ?? expect.unreachable('Missing operation')
  const applied = [{ ...sent, rev: 1, txId: group.txId }]
  const responses = [
    Response.json({ schema, rev: 0 }),
    Response.json({ rev: 1, items: applied }),
    Response.json({ rev: 1, applied, transformed: [], rejected: [] }),
    Response.json({ rev: 1, items: [{ ...applied[0], op: { kind: 'invalid' } }] }),
    Response.json({ code: 'conflict.tenant_changed', requestId: 'req_fixture' }, { status: 409 }),
  ]
  const fetch = vi.fn<typeof globalThis.fetch>(async () => responses.shift() ?? expect.unreachable('Unexpected request'))
  const currentSignal = signal()
  const transport = createHttpBuilderTransport({ tenantId, formId, fetch, csrfToken: () => 'current-token' })
  expect((await transport.getDraft(currentSignal)).data).toEqual({ schema, rev: 0 })
  expect((await transport.getOps(0, currentSignal)).data).toEqual({ rev: 1, items: applied })
  expect((await transport.submit(group, currentSignal)).data).toMatchObject({ rev: 1, applied, rejected: [] })
  expect((await transport.getOps(0, currentSignal)).error).toEqual({ code: 'invalid_response' })
  expect((await transport.getOps(1, currentSignal)).error).toEqual({
    code: 'request_failed', status: 409, apiCode: 'conflict.tenant_changed', requestId: 'req_fixture',
  })
  expect(fetch.mock.calls.slice(0, 3).map(([url]) => url)).toEqual([`${endpoint}/draft`, `${endpoint}/ops?sinceRev=0`, `${endpoint}/ops`])
  for (const [, request] of fetch.mock.calls) {
    expect(request).toMatchObject({ credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: currentSignal })
    expect(new Headers(request?.headers).get('X-WF-Tenant')).toBe(tenantId)
  }
  const body = fetch.mock.calls[2]?.[1]
  expect(new Headers(body?.headers).get('X-WF-CSRF')).toBe('current-token')
  const { baseRev, ...tx } = group
  expect(body?.body).toBe(JSON.stringify({ baseRev, tx }))
})

test('checks the saved revision through tenant-scoped HTTP and rejects malformed diagnostics', async () => {
  const issues = [{ code: 'validator.unknown', severity: 'error', path: ['nodes', 'nd_01', 'validations', 0] }]
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ rev: 8, valid: false, issues }))
    .mockResolvedValueOnce(Response.json({ rev: -1, valid: true, issues: [] }))
  const currentSignal = signal()
  const transport = createHttpBuilderTransport({ tenantId, formId, fetch, csrfToken: () => 'current-token' })
  expect((await transport.checkDraft(currentSignal)).data).toEqual({ rev: 8, valid: false, issues })
  expect((await transport.checkDraft(currentSignal)).error).toEqual({ code: 'invalid_response' })
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe(`${endpoint}/check`)
  expect(options).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: currentSignal })
  const headers = new Headers(options?.headers)
  expect(headers.get('X-WF-CSRF')).toBe('current-token')
  expect(headers.get('X-WF-Tenant')).toBe(tenantId)
})

test('sends publication revision and intent key and decodes publication diagnostics', async () => {
  const issues = [{ code: 'validator.unknown', path: ['nodes', 'nd_01'], message: 'Unknown validator' }]
  const problem = { status: 422, code: 'validation.form_publication', issues }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(problem, { status: 422 }))
  const currentSignal = signal()
  const transport = createHttpBuilderTransport({ tenantId, formId, fetch, csrfToken: () => 'current-token' })
  expect((await transport.publishDraft({ expectedDraftRev: 8, notes: 'Review' }, 'intent-1', currentSignal)).data).toEqual(problem)
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe(`${endpoint}/publish`)
  expect(options).toMatchObject({ method: 'POST', signal: currentSignal, body: JSON.stringify({ expectedDraftRev: 8, notes: 'Review' }) })
  const headers = new Headers(options?.headers)
  expect(headers.get('X-WF-CSRF')).toBe('current-token')
  expect(headers.get('X-WF-Tenant')).toBe(tenantId)
  expect(headers.get('Idempotency-Key')).toBe('intent-1')
})

test('polls every five seconds and retries an interrupted delivery with the same body', async () => {
  vi.useFakeTimers()
  const bodies: string[] = []
  let fetches = 0
  function settledJson(value: unknown): Response {
    const response = new Response()
    // Keep the fake clock independent of native browser body-reading tasks.
    response.json = async () => value
    return response
  }
  const fetch: typeof globalThis.fetch = async (_url, request) => {
    if (request?.method !== 'POST') {
      fetches += 1
      return settledJson({ rev: bodies.length === 2 ? 1 : 0, items: [] })
    }
    if (typeof request.body !== 'string') throw new Error('Missing fixture body')
    bodies.push(request.body)
    if (bodies.length === 1) throw new TypeError('Network interrupted')
    const { tx } = draftRequestSchema.parse(JSON.parse(request.body))
    return settledJson({ rev: 1, applied: [{ ...tx.ops[0], txId: tx.txId, rev: 1 }], transformed: [], rejected: [] })
  }
  const errors: TransportFailure[] = []
  const store = createBuilderStore({ schema: draft(), rev: 0, onSyncError: error => { errors.push(error) } })
  const close = store.connect(createHttpBuilderTransport({ formId, tenantId, fetch }))
  try {
    store.dispatch([printFlag])
    await vi.advanceTimersByTimeAsync(0)
    expect(bodies).toHaveLength(1)
    expect(errors).toEqual([{ code: 'offline' }])
    await vi.advanceTimersByTimeAsync(4_999)
    expect(bodies).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(bodies).toEqual([bodies[0], bodies[0]])
    expect(store.getSnapshot()).toMatchObject({ rev: 1, pending: [], schema: { print: { showQr: true } } })
    expect(fetches).toBe(2)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetches).toBe(3)
    close()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fetches).toBe(3)
  } finally { close(); vi.useRealTimers() }
})

test('loads the latest HTTP draft and preserves edits when the history is unavailable', async () => {
  const schema = draft()
  const latest = { ...schema, print: { ...schema.print, showEmpty: true } }
  const fetch = vi.fn<typeof globalThis.fetch>(async url => {
    if (String(url).endsWith('/draft')) return Response.json({ schema: latest, rev: 1_001 })
    return String(url).endsWith('sinceRev=1001') ? Response.json({ rev: 1_001, items: [] }) : resyncError()
  })
  const store = createBuilderStore({ schema, rev: 0 })
  store.dispatch([printFlag])
  const local = store.getSnapshot()
  const close = store.connect(createHttpBuilderTransport({ formId, tenantId, fetch }))
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(1_001)
    expect(store.getSnapshot()).toMatchObject({
      schema: latest, pending: [], recovery: [{ schema: local.schema, rev: 0, pending: local.pending }],
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${endpoint}/ops?sinceRev=0`, `${endpoint}/draft`])
  } finally { close() }
})

test('settles a valid receipt before preserving the remaining edits across a history gap', async () => {
  const schema = draft()
  const latest = { ...schema, print: { ...schema.print, showQr: true, showEmpty: true } }
  const store = createBuilderStore({ schema, rev: 0 })
  store.dispatch([printFlag])
  store.dispatch([updateField])
  const local = store.getSnapshot()
  let reads = 0
  const transport: BuilderTransport = {
    async getOps() { return reads++ === 0 ? Ok({ rev: 0, items: [] }) : Err({ code: 'resync_required' }) },
    async getDraft() { return Ok({ schema: latest, rev: 3 }) },
    async submit(tx) {
      const envelope = tx.ops[0] ?? expect.unreachable('Missing submitted envelope')
      return Ok({ rev: 3, applied: [{ ...envelope, rev: 3, txId: tx.txId }], rejected: [] })
    },
  }
  const close = store.connect(transport)
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(3)
    expect(store.getSnapshot().recovery).toEqual([{ schema: local.schema, rev: 0, pending: local.pending.slice(1) }])
    expect(store.getSnapshot()).toMatchObject({ schema: latest, pending: [] })
  } finally { close() }
})

test('preserves uncertainty if the reply cannot identify the sent operation', async () => {
  const schema = draft()
  const store = createBuilderStore({ schema, rev: 0 })
  store.dispatch([printFlag])
  const local = store.getSnapshot()
  const close = store.connect({
    async getOps() { return Ok({ rev: 0, items: [] }) },
    async getDraft() { return Ok({ schema, rev: 2 }) },
    async submit(tx) { return Ok({ rev: 1, applied: [{ rev: 1, txId: tx.txId, opId: 'wrong', op: printFlag }], rejected: [] }) },
  })
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    expect(store.getSnapshot().recovery).toEqual([{ schema: local.schema, rev: 0, pending: local.pending,
      uncertainTxId: local.pending[0]?.txId }])
  } finally { close() }
})

test('preserves a group without marking it uncertain when the server refuses its base revision', async () => {
  const schema = draft()
  const store = createBuilderStore({ schema, rev: 0 })
  store.dispatch([printFlag])
  const local = store.getSnapshot()
  const close = store.connect({
    async getOps() { return Ok({ rev: 0, items: [] }) },
    async getDraft() { return Ok({ schema, rev: 1_001 }) },
    async submit() { return Err({ code: 'resync_required' }) },
  })
  try {
    await expect.poll(() => store.getSnapshot().rev).toBe(1_001)
    expect(store.getSnapshot().recovery).toEqual([{ schema: local.schema, rev: 0, pending: local.pending }])
  } finally { close() }
})

test('retries the history read after a committed receipt without sending the transaction again', async () => {
  const schema = draft()
  const remote = transaction('remote', [updateField])
  const remoteOp = remote.ops[0] ?? expect.unreachable('Missing remote operation')
  const errors: TransportFailure[] = []
  const store = createBuilderStore({ schema, rev: 0, onSyncError: error => { errors.push(error) } })
  const submit = vi.fn<BuilderTransport['submit']>(async tx => {
    const envelope = tx.ops[0] ?? expect.unreachable('Missing submitted operation')
    return Ok({ rev: 2, applied: [{ ...envelope, rev: 2, txId: tx.txId }], rejected: [] })
  })
  let fetches = 0
  let wake: (() => void) | undefined
  store.dispatch([printFlag])
  const close = store.connect({
    submit,
    async getOps() {
      fetches += 1
      if (fetches === 1) return Ok({ rev: 0, items: [] })
      if (fetches === 2) return Err({ code: 'offline' })
      const tx = submit.mock.calls[0]?.[0] ?? expect.unreachable('Missing transaction')
      const envelope = tx.ops[0] ?? expect.unreachable('Missing operation')
      return Ok({ rev: 2, items: [{ ...remoteOp, rev: 1, txId: remote.txId }, { ...envelope, rev: 2, txId: tx.txId }] })
    },
    subscribe(listener) { wake = listener; return () => { wake = undefined } },
  })
  try {
    await expect.poll(() => errors).toEqual([{ code: 'offline' }])
    wake?.()
    await expect.poll(() => store.getSnapshot().rev).toBe(2)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(store.getSnapshot().recovery).toEqual([])
  } finally { close() }
})
