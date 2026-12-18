import { expect, test, vi } from 'vitest'
import { emptySchema, newId } from '@wrongform/schema'
import { createRespondentClient, createWrongformClient, createWrongformRequest, csrfFromCookie, paginate, readFormJson, WrongformApiError } from './index.js'
import { createRespondentClient as respondentEntry, WrongformApiError as respondentError } from './respondent.js'

test('shares the respondent client and error class between the SDK entries', () => {
  expect(respondentEntry).toBe(createRespondentClient)
  expect(respondentError).toBe(WrongformApiError)
})

test.each([undefined, 'fixture-api-key'])('sends only invitation authority to the acceptance endpoint with API key %s', async apiKey => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const csrfToken = vi.fn(() => 'fixture-csrf')
  const client = createWrongformClient({ baseUrl: 'https://forms.example.test', fetch, csrfToken, tenantId: 'tnt_fixture',
    ...(apiKey && { apiKey }) })
  const { signal } = new AbortController()
  await client.acceptInvitation('fixture-invitation', signal)
  const [url, request] = fetch.mock.calls[0] ?? []
  expect(url).toBe('https://forms.example.test/api/v1/invitations/accept')
  expect(request).toMatchObject({ method: 'POST', credentials: 'omit', signal, redirect: 'error' })
  expect(Object.fromEntries(new Headers(request?.headers))).toEqual({
    accept: 'application/json', authorization: 'Bearer fixture-invitation',
  })
  expect(csrfToken).not.toHaveBeenCalled()
})

test('reads authenticated response-edit options through the SDK root', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json([]))
  const client = createWrongformClient({ fetch, csrfToken: () => 'fixture-csrf' })
  await expect(client.submissionEditOptions('sub_fixture', { path: ['country'], q: 'a', values: {} }, '"fixture"'))
    .resolves.toEqual([])
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe('/api/v1/submissions/sub_fixture/edit-options')
  expect(new Headers(request?.headers).get('if-match')).toBe('"fixture"')
  expect(new Headers(request?.headers).get('x-wf-csrf')).toBe('fixture-csrf')
})

test('lists forms with encoded search, status, cursor and tenant context', async () => {
  const form = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'request', title: 'Request', status: 'draft', draftRev: 4,
    currentVersionId: null, themeId: null, createdBy: 'usr_fixture', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T15:00:00Z' }
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ items: [form], nextCursor: 'another' }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const signal = new AbortController().signal
  await expect(client.forms('next+page', signal, { q: 'a & b', status: 'draft' })).resolves.toEqual({ items: [form], nextCursor: 'another' })
  const [path, request] = fetch.mock.calls[0] ?? []
  const url = new URL(String(path), 'https://forms.example.test')
  expect(url.pathname).toBe('/api/v1/forms')
  expect(Object.fromEntries(url.searchParams)).toEqual({ cursor: 'next+page', q: 'a & b', status: 'draft' })
  expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  expect(request?.signal).toBe(signal)
})

test('paginates draft destinations and keeps the idempotency key on creation', async () => {
  const form = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'request', title: 'Request', status: 'draft', draftRev: 0,
    currentVersionId: null, themeId: null, createdBy: 'usr_fixture', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }
  const destinations = { items: [{ id: 'ws_fixture', name: 'Project' }], nextCursor: null }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(destinations)).mockResolvedValueOnce(Response.json(form, { status: 201 }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  await expect(client.formWorkspaceOptions('cursor')).resolves.toEqual(destinations)
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/forms/workspace-options?cursor=cursor')
  const input = { title: 'Request', workspaceId: 'ws_fixture' }
  await expect(client.createBlankForm(input, 'draft-key')).resolves.toEqual(form)
  const [path, request] = fetch.mock.calls[1] ?? []
  expect(path).toBe('/api/v1/forms')
  expect(request).toMatchObject({ method: 'POST', body: JSON.stringify(input) })
  expect(new Headers(request?.headers).get('idempotency-key')).toBe('draft-key')
  expect(new Headers(request?.headers).get('x-wf-csrf')).toBe('csrf')
  expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
})

test('validates imports with the shared schema and sends the source with the creation key', async () => {
  const schema = emptySchema('tr')
  expect(readFormJson('{')).toBeUndefined()
  expect(readFormJson(JSON.stringify({ ...schema, pages: schema.pages.map(page => ({ ...page, children: [newId('nd')] })) }))).toBeUndefined()
  expect(readFormJson(JSON.stringify(schema))).toEqual(schema)
  const form = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'request', title: 'Request', status: 'draft', draftRev: 0,
    currentVersionId: null, themeId: null, createdBy: 'usr_fixture', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T15:00:00Z' }
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(form, { status: 201 }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  await expect(client.createImportedForm({ title: 'Request', workspaceId: 'ws_fixture', schema }, 'import-key')).resolves.toEqual(form)
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe('/api/v1/forms')
  expect(request).toMatchObject({ method: 'POST', body: JSON.stringify({ title: 'Request', workspaceId: 'ws_fixture', from: { importSchema: schema } }) })
  expect(new Headers(request?.headers).get('idempotency-key')).toBe('import-key')
})

test('reads the form revision and submits the title with the matching ETag', async () => {
  const form = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'request', title: 'Request', status: 'draft', draftRev: 0,
    currentVersionId: null, themeId: null, createdBy: 'usr_fixture', createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }
  const renamed = { ...form, title: 'Equipment request' }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(form, { headers: { etag: '"first"' } }))
    .mockResolvedValueOnce(Response.json(renamed, { headers: { etag: '"second"' } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const { etag } = await client.form(form.id)
  expect(etag).toBe('"first"')
  await expect(client.renameForm(form.id, renamed.title, etag)).resolves.toEqual({ value: renamed, etag: '"second"' })
  const [path, request] = fetch.mock.calls[1] ?? []
  expect(path).toBe('/api/v1/forms/frm_fixture')
  expect(request).toMatchObject({ method: 'PATCH', body: JSON.stringify({ title: renamed.title }) })
  expect(new Headers(request?.headers).get('if-match')).toBe(etag)
})

test('encodes an audit filter alongside the cursor and keeps the tenant and abort signal', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ items: [], nextCursor: null }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const filter = { actor: { type: 'user' as const, id: 'alice & bob' }, subject: { id: 'role/one?' }, action: 'role.created' }
  const signal = new AbortController().signal
  await client.audit('next+page', signal, filter)
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(typeof path).toBe('string')
  const url = new URL(String(path), 'https://forms.example.test')
  expect(url.pathname).toBe('/api/v1/audit')
  expect(url.searchParams.get('cursor')).toBe('next+page')
  expect(url.searchParams.get('filter')).toBe(JSON.stringify(filter))
  expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  expect(request?.signal).toBe(signal)
  await client.audit(null, undefined, {})
  expect(fetch.mock.calls[1]?.[0]).toBe('/api/v1/audit')
})

test('keeps tenant scope on organization AI requests and omits it from platform AI requests', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const send = createWrongformRequest({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  await send('/ai/settings', 'GET')
  await send('/ai/connection', 'POST')
  await send('/ai/builder/generate', 'POST', { prompt: 'Create a contact form' }, undefined, { headers: { Accept: 'text/event-stream' } })
  await send('/api/platform/v1/ai/pricing', 'GET')
  expect(fetch.mock.calls.map(([path, init]) => [path, new Headers(init?.headers).get('x-wf-tenant')])).toEqual([
    ['/api/v1/ai/settings', 'tnt_fixture'], ['/api/v1/ai/connection', 'tnt_fixture'],
    ['/api/v1/ai/builder/generate', 'tnt_fixture'], ['/api/platform/v1/ai/pricing', null],
  ])
})

test('opens the edit proposal stream with form selection, tenant scope and cancellation', async () => {
  const stream = new Response(null, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(stream)
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  const signal = new AbortController().signal
  const input = { instruction: 'Rename a field', selection: ['nd_01'] } as const
  await expect(client.proposeFormAiEdit('frm_fixture', input, signal)).resolves.toBe(stream)
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe('/api/v1/forms/frm_fixture/ai/edit')
  expect(request).toMatchObject({ method: 'POST', signal, body: JSON.stringify(input) })
  expect(Object.fromEntries(new Headers(request?.headers))).toMatchObject({
    accept: 'text/event-stream', 'x-wf-csrf': 'csrf', 'x-wf-tenant': 'tnt_fixture',
  })
})

test('sends the form chat history in an authenticated, abortable event-stream request', async () => {
  const events = new Response(null, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(events)
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  const signal = new AbortController().signal
  const input = { message: 'What should I change?', history: [
    { role: 'user', content: 'What does this form collect?' },
    { role: 'assistant', content: 'It records the request details.' },
  ] } as const
  await expect(client.chatAboutForm('frm_fixture', input, signal)).resolves.toBe(events)
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe('/api/v1/forms/frm_fixture/ai/chat')
  expect(request).toMatchObject({ method: 'POST', signal, body: JSON.stringify(input) })
  expect(Object.fromEntries(new Headers(request?.headers))).toMatchObject({
    accept: 'text/event-stream', 'x-wf-csrf': 'csrf', 'x-wf-tenant': 'tnt_fixture',
  })
})

test('reads the scoped AI conversation and sends the saved revision without replaying messages', async () => {
  const etag = '"chat-revision"'
  const messages = [{ role: 'user', content: 'Tell me about this form' }, { role: 'assistant', content: 'It records requests.' }]
  const events = new Response(null, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ messages }, { headers: { ETag: etag } }))
    .mockResolvedValueOnce(events)
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  const signal = new AbortController().signal
  await expect(client.formAiConversation('frm_fixture', signal)).resolves.toEqual({ etag, value: { messages } })
  await expect(client.continueFormAiConversation('frm_fixture', 'What else?', etag, signal)).resolves.toBe(events)
  const [get, post] = fetch.mock.calls
  expect(get?.[0]).toBe('/api/v1/forms/frm_fixture/ai/chat')
  expect(get?.[1]).toMatchObject({ method: 'GET', signal })
  expect(post?.[0]).toBe(get?.[0])
  expect(post?.[1]).toMatchObject({ method: 'POST', signal, body: JSON.stringify({ message: 'What else?' }) })
  expect(Object.fromEntries(new Headers(post?.[1]?.headers))).toMatchObject({
    accept: 'text/event-stream', 'if-match': etag, 'x-wf-csrf': 'csrf', 'x-wf-tenant': 'tnt_fixture',
  })
})

test('only reads a unique CSRF cookie and sends the current value on each write', async () => {
  const first = 'A'.repeat(43)
  const second = 'B'.repeat(43)
  expect(csrfFromCookie(`theme=light; wf_csrf=${first}`)).toBe(first)
  expect(csrfFromCookie(`wf_csrf=${first}; wf_csrf=${second}`)).toBeUndefined()
  expect(csrfFromCookie('wf_csrf=%20')).toBeUndefined()
  expect(csrfFromCookie(`wf_csrf=${first}; __Host-wf_csrf=${second}`)).toBe(second)
  expect(csrfFromCookie(`wf_csrf=${first}; __Host-wf_csrf=${second}; __Host-wf_csrf=${second}`)).toBeUndefined()
  expect(csrfFromCookie(`wf_csrf=${first}; __Host-wf_csrf=`)).toBeUndefined()
  let current = first
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const client = createWrongformClient({ fetch, csrfToken: () => current })
  await client.selectTenant('tnt_fixture')
  current = second
  await client.logout()
  expect(fetch.mock.calls.map(([path, init]) => [path, new Headers(init?.headers).get('x-wf-csrf'), init?.credentials, init?.redirect]))
    .toEqual([['/api/v1/session/switch-tenant', first, 'same-origin', 'error'], ['/api/v1/auth/logout', second, 'same-origin', 'error']])
})

test('reports server problem codes and rejects incomplete successful responses', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ code: 'tenant.suspended', requestId: 'req_fixture' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ activeTenantId: null }))
  const client = createWrongformClient({ fetch })
  await expect(client.profile()).rejects.toMatchObject({ status: 403, code: 'tenant.suspended', requestId: 'req_fixture' })
  await expect(client.profile()).rejects.toMatchObject({ status: 200, code: 'http.invalid_response' })
})

test('reads SMTP setup availability and sends the pair only in the setup request body', async () => {
  const status = { required: true, publicUrl: 'https://portal.example.test', smtpSetupAvailable: true }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(status))
    .mockResolvedValueOnce(Response.json({ required: true }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const client = createWrongformClient({ fetch })
  await expect(client.setupStatus()).resolves.toEqual(status)
  await expect(client.setupStatus()).resolves.toEqual({ required: true })
  const input = { email: 'operator@example.test', name: 'Operator', password: 'fixture passphrase',
    smtp: { url: 'smtps://fixture:fixture-password@smtp.example.test', from: 'WrongForm <fixture@example.test>' } }
  await client.createFirstAdministrator('fixture-key', input)
  const [url, request] = fetch.mock.calls[2] ?? []
  expect(url).toBe('/api/v1/setup')
  expect(request?.method).toBe('POST')
  expect(new Headers(request?.headers).get('x-wf-setup-key')).toBe('fixture-key')
  expect(request?.body).toBe(JSON.stringify(input))
})

test('keeps the respondent draft PUT alive with its bearer header and no cookies', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const client = createRespondentClient({ fetch })
  const draft = { pageId: 'pg_fixture', values: { answer: 'Saved' } }
  await client.saveDraft('rs_fixture', 'fixture-proof', draft, undefined, { keepalive: true })
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe('/api/public/v1/sessions/rs_fixture/draft')
  expect(request).toMatchObject({ method: 'PUT', keepalive: true, credentials: 'omit', body: JSON.stringify(draft) })
  expect(new Headers(request?.headers).get('authorization')).toBe('Bearer fixture-proof')
})

test('loads scoped form media and sends the original image with CSRF and a retry key', async () => {
  const file = new File([new Uint8Array([5, 6, 9])], 'çizim.png', { type: 'image/png' })
  const ref = { fileId: 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV', name: file.name, size: 3, mime: 'image/png' }
  const signedUrl = 'https://forms.example.test/files/fixture?exp=1&sig=fixture'
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: [ref], nextCursor: null }))
    .mockResolvedValueOnce(Response.json({ file: ref, status: 'clean' }, { status: 201 }))
    .mockResolvedValueOnce(Response.json({ url: signedUrl, expiresAt: '2030-07-14T09:35:00.000Z' }))
    .mockResolvedValueOnce(new Response(file, { headers: { 'Content-Type': file.type } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf' })
  const signal = new AbortController().signal
  expect(await client.formMedia('frm_fixture', 'next', signal)).toEqual({ items: [ref], nextCursor: null })
  expect(await client.uploadFormMedia('frm_fixture', file, 'attempt-fixture', signal)).toEqual({ file: ref, status: 'clean' })
  const preview = await client.previewFormMedia('frm_fixture', ref.fileId, signal)
  expect(await preview.bytes()).toEqual(new Uint8Array([5, 6, 9]))
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
    '/api/v1/forms/frm_fixture/media?cursor=next', '/api/v1/forms/frm_fixture/media',
    `/api/v1/forms/frm_fixture/media/${ref.fileId}/url`, signedUrl,
  ])
  const headers = new Headers(fetch.mock.calls[1]?.[1]?.headers)
  expect(headers.get('X-WF-CSRF')).toBe('csrf')
  expect(headers.get('X-WF-Tenant')).toBe('tnt_fixture')
  expect(headers.get('X-WF-Filename')).toBe('%C3%A7izim.png')
  expect(headers.get('Content-Type')).toBe('image/png')
  expect(headers.get('Idempotency-Key')).toBe('attempt-fixture')
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(file)
  expect(fetch.mock.calls[3]?.[1]).toMatchObject({ signal, credentials: 'omit', redirect: 'error' })
  expect(new Headers(fetch.mock.calls[2]?.[1]?.headers).get('x-wf-media-transport')).toBe('stream')
})

test.each(['forms', 'themes'] as const)('opens management %s image previews in one authorized request', async collection => {
  const fileId = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('preview', { headers: { 'Content-Type': 'image/webp' } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const signal = new AbortController().signal
  const preview = collection === 'forms' ? client.previewFormMedia : client.previewThemeMedia
  expect(await (await preview('fixture', fileId, signal)).text()).toBe('preview')
  expect(fetch).toHaveBeenCalledOnce()
  const [path, request] = fetch.mock.calls[0] ?? []
  expect(path).toBe(`/api/v1/${collection}/fixture/media/${fileId}/url`)
  expect(request).toMatchObject({ signal, credentials: 'same-origin', redirect: 'error' })
  const headers = new Headers(request?.headers)
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  expect(headers.get('x-wf-media-transport')).toBe('stream')
})

test('loads published media without sending the respondent bearer to the file address', async () => {
  const fileId = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
  const signedUrl = 'https://forms.example.test/files/fixture?exp=1&sig=fixture'
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ url: signedUrl, expiresAt: '2030-07-14T09:35:00.000Z' }))
    .mockResolvedValueOnce(new Response('preview', { headers: { 'Content-Type': 'image/png' } }))
  const client = createRespondentClient({ fetch })
  const signal = new AbortController().signal
  const media = await client.previewMedia('rs_fixture', 'fixture-token', fileId, signal)
  expect(await media.text()).toBe('preview')
  const [route, issue] = fetch.mock.calls[0] ?? []
  expect(route).toBe(`/api/public/v1/sessions/rs_fixture/media/${fileId}/url`)
  expect(new Headers(issue?.headers).get('authorization')).toBe('Bearer fixture-token')
  expect(new Headers(issue?.headers).get('x-wf-media-transport')).toBe('stream')
  const [resolved, open] = fetch.mock.calls[1] ?? []
  expect(resolved).toBe(signedUrl)
  expect(open).toMatchObject({ signal, credentials: 'omit', redirect: 'error' })
  expect(new Headers(open?.headers).has('authorization')).toBe(false)
})

test('streams a published image with the respondent credential in one request', async () => {
  const fileId = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('preview', { headers: { 'Content-Type': 'image/webp' } }))
  const client = createRespondentClient({ fetch })
  const signal = new AbortController().signal
  expect(await (await client.previewMedia('rs_fixture', 'fixture-token', fileId, signal)).text()).toBe('preview')
  expect(fetch).toHaveBeenCalledOnce()
  const [route, opts] = fetch.mock.calls[0] ?? []
  expect(route).toBe(`/api/public/v1/sessions/rs_fixture/media/${fileId}/url`)
  expect(opts).toMatchObject({ signal, credentials: 'omit', redirect: 'error' })
  expect(new Headers(opts?.headers).get('authorization')).toBe('Bearer fixture-token')
})

test('requests a challenge for the pinned publication and keeps personal link tokens out of the URL', async () => {
  const proof = { challenge: 'TU1NTU1NTU1NTU1NTU1NTQ', difficulty: 16,
    expiresAt: '2030-07-14T09:32:00.000Z', sig: 'a'.repeat(43) }
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json(proof))
  const client = createRespondentClient({ fetch })
  const signal = new AbortController().signal
  const version = 'fv_fixture'
  expect(await client.proofChallenge({ tenantSlug: 'demo', slug: 'request' }, version, signal)).toEqual(proof)
  expect(await client.proofChallenge({ token: 'personal-fixture' }, version, signal)).toEqual(proof)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/public/v1/pow/challenge?tenantSlug=demo&slug=request', '/api/public/v1/pow/challenge',
  ])
  const [, personal] = fetch.mock.calls[1] ?? []
  const headers = new Headers(personal?.headers)
  expect(headers.get('Authorization')).toBe('Bearer personal-fixture')
  expect(headers.get('X-WF-Form-Version')).toBe(version)
  expect(personal).toMatchObject({ signal, credentials: 'omit', cache: 'no-store' })
})

test('submits the published form using its bearer and the original idempotency key', async () => {
  const receipt = {
    submissionId: 'sub_01ARZ3NDEKTSV4RRFFQ69G5FAV', number: 42,
    confirmation: { kind: 'message', title: 'Response received', body: 'Thank you', showPdfDownload: false, showEditLink: false },
  }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(receipt))
  const client = createRespondentClient({ fetch })
  const values = { address: [{ city: 'Ankara' }] }
  const input = { values, visitedPages: ['pg_01'], clientDurationMs: 1200, honeypot: '' }
  const signal = new AbortController().signal
  await expect(client.submit('rs_fixture', 'fixture-proof', input, 'first-attempt', signal)).resolves.toEqual(receipt)
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe('/api/public/v1/sessions/rs_fixture/submit')
  expect(options).toMatchObject({ method: 'POST', credentials: 'omit', signal, body: JSON.stringify(input) })
  const headers = new Headers(options?.headers)
  expect(headers.get('Authorization')).toBe('Bearer fixture-proof')
  expect(headers.get('Idempotency-Key')).toBe('first-attempt')
  expect(headers.get('X-WF-CSRF')).toBeNull()
})

test('keeps the path and label of server issues on a rejected form response', async () => {
  const issues = [{ code: 'core.required', message: 'A department is required', path: ['team', 0, 'department'] }]
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({
    code: 'validation.failed', requestId: 'req_fixture', issues,
  }, { status: 422 }))
  const client = createRespondentClient({ fetch })
  await expect(client.submit('rs_fixture', 'fixture-proof', { values: {}, visitedPages: [], clientDurationMs: 100 }, 'same-attempt'))
    .rejects.toMatchObject({ status: 422, code: 'validation.failed', requestId: 'req_fixture', issues })
})

test('validates respondent redirect and private file URLs without URL.canParse', async () => {
  vi.stubGlobal('URL', Object.defineProperty(class extends URL {}, 'canParse', { value: undefined }))
  try {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createRespondentClient({ fetch })
    const input = { values: {}, visitedPages: [], clientDurationMs: 100 }
    const receipt = (url: string) => ({
      submissionId: 'sub_01ARZ3NDEKTSV4RRFFQ69G5FAV', number: 42, confirmation: { kind: 'redirect', url },
    })
    const submit = (url: string) => {
      fetch.mockResolvedValueOnce(Response.json(receipt(url)))
      return client.submit('rs_fixture', 'fixture-proof', input, 'first-attempt')
    }
    for (const url of ['https://forms.example.test/thanks', 'http://forms.example.test/thanks']) {
      await expect(submit(url)).resolves.toEqual(receipt(url))
    }
    for (const url of ['/thanks', 'https://[broken', 'ftp://forms.example.test/thanks']) {
      await expect(submit(url)).rejects.toMatchObject({ code: 'http.invalid_response' })
    }

    const signedUrl = 'https://storage.example.test/files/fixture?exp=1&sig=fixture'
    fetch.mockResolvedValueOnce(Response.json({ url: signedUrl, expiresAt: '2030-07-14T09:35:00.000Z' }))
      .mockResolvedValueOnce(new Response('preview', { headers: { 'Content-Type': 'image/png' } }))
    const preview = await client.previewMedia('rs_fixture', 'fixture-proof', 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV')
    expect(await preview.text()).toBe('preview')
    const [target, request] = fetch.mock.lastCall ?? []
    expect(target).toBe(signedUrl)
    expect(request?.credentials).toBe('omit')
    expect(new Headers(request?.headers).has('authorization')).toBe(false)
  } finally { vi.unstubAllGlobals() }
})

test('reads tenant-scoped inbox pages with JSON filters and a separate event cursor', async () => {
  const formId = newId('frm')
  const id = newId('sub')
  const versionId = newId('fv')
  const when = '2026-03-16T12:15:00Z'
  const summary = { id, formId, versionId, version: 1, number: 2, status: 'new', createdAt: when, updatedAt: when,
    assigneeId: null, tags: [], respondentEmail: null }
  const listing = { form: { id: formId, title: 'Requests', workspaceId: newId('ws'), statuses: [] }, fields: [{ field: 'status', kind: 'text' }], nextCursor: null, latestNumber: 2,
    items: [{ ...summary, meta: { locale: 'en', country: null, device: null, source: 'web' }, cells: {}, truncatedColumns: [] }] }
  const detail = { ...summary, meta: { source: 'web' }, values: { title: 'Request' }, files: [], events: [],
    nextEventCursor: null, publication: { id: versionId, version: 1, schema: emptySchema('en'), pluginLock: {} } }
  const notifications = { receipt: 'sent', team: [{ status: 'retry_wait', count: 1 }] }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(listing))
    .mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(notifications))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const filter = { field: 'status', op: 'eq', value: 'new' } as const
  const signal = new AbortController().signal
  await expect(client.submissions(formId, { filter, columns: ['status'] }, 'list-page', signal)).resolves.toEqual(listing)
  await expect(client.submission(id, 'event-page', signal)).resolves.toEqual(detail)
  await expect(client.submissionNotifications(id, signal)).resolves.toEqual(notifications)
  const [listCall, detailCall, notificationsCall] = fetch.mock.calls
  const url = new URL(String(listCall?.[0]), 'https://forms.example.test')
  expect(url.pathname).toBe('/api/v1/forms/' + formId + '/submissions')
  expect(Object.fromEntries(url.searchParams)).toEqual({ filter: JSON.stringify(filter), columns: '["status"]', cursor: 'list-page' })
  expect(detailCall?.[0]).toBe('/api/v1/submissions/' + id + '?cursor=event-page')
  expect(notificationsCall?.[0]).toBe('/api/v1/submissions/' + id + '/notifications')
  for (const [, request] of fetch.mock.calls) {
    expect(request?.signal).toBe(signal)
    expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  }
})

test('looks up eligible assignees and writes the selected response metadata with tenant and CSRF headers', async () => {
  const formId = newId('frm')
  const assigneeId = newId('usr')
  const directory = { items: [{ id: assigneeId, name: 'Ada Review' }], nextCursor: null }
  const result = { matched: 1, updated: 1 }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(directory)).mockResolvedValueOnce(Response.json(result))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const signal = new AbortController().signal
  await expect(client.submissionAssignees(formId, 'Ada Review', 'members-page', signal)).resolves.toEqual(directory)
  const update = { formId, ids: [newId('sub')], action: 'assign', params: { assigneeId } } as const
  await expect(client.updateSubmissions(update, signal)).resolves.toEqual(result)
  const [lookup, mutation] = fetch.mock.calls
  expect(lookup?.[0]).toBe(`/api/v1/forms/${formId}/submissions/assignees?q=Ada+Review&cursor=members-page`)
  expect(mutation).toEqual(['/api/v1/submissions/bulk', expect.objectContaining({ method: 'POST', body: JSON.stringify(update), signal })])
  for (const [, request] of fetch.mock.calls) expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  expect(new Headers(mutation?.[1]?.headers).get('x-wf-csrf')).toBe('csrf-fixture')
})

test('reads available inbox plugin actions and executes the selected action in the current tenant', async () => {
  const formId = newId('frm')
  const action = { pluginId: 'review-tool', name: 'queue', label: { en: 'Queue review' }, icon: 'check',
    scope: 'both', paramsSchema: { type: 'object' } } as const
  const reply = { message: { en: 'Review queued' } }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ items: [action] })).mockResolvedValueOnce(Response.json(reply))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  await expect(client.inboxActions(formId)).resolves.toEqual({ items: [action] })
  const body = { ids: [newId('sub')], mode: 'single', params: { note: 'Read this' } } as const
  await expect(client.runInboxAction(formId, action, body)).resolves.toEqual(reply)
  const path = `/api/v1/forms/${formId}/inbox-actions`
  const [lookup, mutation] = fetch.mock.calls
  expect(lookup?.[0]).toBe(path)
  expect(mutation).toEqual([path + '/review-tool/queue', expect.objectContaining({ method: 'POST', body: JSON.stringify(body) })])
  for (const [, request] of fetch.mock.calls) expect(new Headers(request?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  expect(new Headers(mutation?.[1]?.headers).get('x-wf-csrf')).toBe('csrf-fixture')
})

test('uses tenant scope for an attachment grant and omits credentials when opening the signed file', async () => {
  const file = newId('fil')
  const url = 'https://storage.example.test/private/file'
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ code: 'http.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ url, expiresAt: '2026-03-16T12:15:00Z' }))
    .mockResolvedValueOnce(new Response('file contents', { headers: { 'Content-Type': 'text/plain' } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const signal = new AbortController().signal
  expect(await (await client.submissionAttachment(file, signal)).text()).toBe('file contents')
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/files/' + file + '/download?disposition=inline')
  expect(fetch.mock.calls[1]?.[0]).toBe('/api/v1/files/' + file + '/url?disposition=inline')
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
  expect(fetch.mock.calls[2]).toEqual([url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal }])
})

test('streams authorized attachments directly and refuses legacy fallback for a denied file', async () => {
  const file = newId('fil')
  const tenantId = newId('tnt')
  const path = `/api/v1/files/${file}/download`
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response('document', { headers: { 'Content-Type': 'application/pdf' } }))
    .mockResolvedValueOnce(Response.json({ code: 'file.not_found' }, { status: 404 }))
  const client = createWrongformClient({ fetch, tenantId })
  expect(await (await client.submissionAttachment(file)).text()).toBe('document')
  expect(fetch.mock.calls[0]?.[0]).toBe(path + '?disposition=inline')
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('x-wf-tenant')).toBe(tenantId)
  await expect(client.submissionAttachment(file)).rejects.toMatchObject({ status: 404, code: 'file.not_found' })
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('saves and revises a response view with the supplied idempotency key and ETag', async () => {
  const formId = newId('frm')
  const id = newId('svw')
  const at = '2026-03-16T12:15:00Z'
  const view = { id, formId, name: 'My requests', visibility: 'personal', query: {}, revision: 1, createdAt: at, updatedAt: at }
  const changed = { ...view, name: 'Team requests', visibility: 'shared', revision: 2 }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(view, { status: 201, headers: { etag: '"first"' } }))
    .mockResolvedValueOnce(Response.json(changed, { headers: { etag: '"second"' } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture' })
  const created = await client.createSavedView(formId, { name: 'My requests', visibility: 'personal', query: {} }, 'create-view')
  const updated = await client.updateSavedView(formId, id, { name: 'Team requests', visibility: 'shared' }, created.etag)
  expect(created.value).toEqual(view)
  expect(updated).toEqual({ value: changed, etag: '"second"' })
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/forms/' + formId + '/views')
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('idempotency-key')).toBe('create-view')
  expect(fetch.mock.calls[1]?.[0]).toBe('/api/v1/forms/' + formId + '/views/' + id)
  expect(new Headers(fetch.mock.calls[1]?.[1]?.headers).get('if-match')).toBe('"first"')
})

test('removes a saved view and hides a response with tenant scope and the selected revisions', async () => {
  const formId = newId('frm')
  const viewId = newId('svw')
  const submissionId = newId('sub')
  const signal = new AbortController().signal
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  await client.deleteSavedView(formId, viewId, '"view-revision"', signal)
  await client.hideSubmission(submissionId, '"response-revision"', signal)
  expect(fetch.mock.calls.map(([url, init]) => [url, init?.method, new Headers(init?.headers).get('if-match')])).toEqual([
    ['/api/v1/forms/' + formId + '/views/' + viewId, 'DELETE', '"view-revision"'],
    ['/api/v1/submissions/' + submissionId, 'DELETE', '"response-revision"'],
  ])
  for (const [, request] of fetch.mock.calls) {
    expect(request?.signal).toBe(signal)
    const headers = new Headers(request?.headers)
    expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
    expect(headers.get('x-wf-csrf')).toBe('csrf-fixture')
  }
})

test('scopes an API key to the tenant origin and keeps other authentication models separate', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}))
  const csrfToken = vi.fn(() => 'session-csrf')
  const request = createWrongformRequest({ baseUrl: 'https://forms.example.test/', apiKey: 'fixture-key', fetch, csrfToken })
  await request('/submissions/bulk', 'POST', { ids: [] })
  await request('/api/platform/v1/tenants', 'GET')
  await request('/api/public/v1/sessions/fixture', 'GET', undefined, undefined, { headers: { Authorization: 'Bearer respondent-fixture' } })
  const [tenant, platform, respondent] = fetch.mock.calls
  expect(tenant?.[0]).toBe('https://forms.example.test/api/v1/submissions/bulk')
  expect(new Headers(tenant?.[1]?.headers).get('authorization')).toBe('Bearer fixture-key')
  expect(new Headers(platform?.[1]?.headers).has('authorization')).toBe(false)
  expect(new Headers(respondent?.[1]?.headers).get('authorization')).toBe('Bearer respondent-fixture')
  expect(tenant?.[1]).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(csrfToken).not.toHaveBeenCalled()
  expect(() => createWrongformRequest({ baseUrl: 'file:///tmp/' })).toThrow(TypeError)
})

test('paginates lazily and rejects a repeated server cursor', async () => {
  const load = vi.fn(async (cursor: string | null) => cursor === null
    ? { items: ['first', 'second'], nextCursor: 'opaque+/=' }
    : { items: ['third'], nextCursor: 'opaque+/=' })
  const first = paginate(load)
  expect(load).not.toHaveBeenCalled()
  await expect(first.next()).resolves.toMatchObject({ value: 'first', done: false })
  await first.return()
  expect(load.mock.calls).toEqual([[null, undefined]])
  const values: string[] = []
  const read = async () => { for await (const item of paginate(load)) values.push(item) }
  await expect(read()).rejects.toMatchObject({ code: 'http.invalid_response' })
  expect(values).toEqual(['first', 'second', 'third'])
  expect(load.mock.calls).toContainEqual(['opaque+/=', undefined])
})

test.each([
  { status: 429, header: '12', seconds: 12 },
  { status: 429, header: '0', seconds: 0 },
  { status: 429, header: undefined, seconds: undefined },
  { status: 429, header: '1.5', seconds: undefined },
  { status: 429, header: '9007199254740992', seconds: undefined },
  { status: 503, header: '12', seconds: undefined },
])('exposes an integer rate-limit delay from $status with header $header', async ({ status, header, seconds }) => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'rate_limited' }, {
    status, ...(header !== undefined && { headers: { 'Retry-After': header } }),
  }))
  const client = createWrongformClient({ fetch })
  await expect(client.createResponseExport(newId('frm'), { format: 'csv' }, 'export-fixture'))
    .rejects.toMatchObject({ status, code: 'rate_limited', retryAfterSeconds: seconds })
  expect(fetch).toHaveBeenCalledOnce()
})

test('creates and downloads a response export within the configured tenant origin', async () => {
  const formId = newId('frm')
  const exportId = newId('exp')
  const at = '2026-03-16T12:15:00Z'
  const relative = `/api/v1/exports/${exportId}/download?exp=42&sig=fixture`
  const job = { id: exportId, formId, format: 'csv', status: 'ready', processedCount: 1, rowCount: 1,
    failureCode: null, createdAt: at, completedAt: at, expiresAt: at }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ id: exportId, status: 'queued' }, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ items: [job], nextCursor: null, formats: ['csv'] }))
    .mockResolvedValueOnce(Response.json(job))
    .mockResolvedValueOnce(new Response('Response number\r\n1\r\n'))
    .mockResolvedValueOnce(Response.json({ url: 'https://other.example.test/' + relative, expiresAt: at }))
    .mockResolvedValueOnce(Response.json({ code: 'http.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ url: relative, expiresAt: at }))
    .mockResolvedValueOnce(new Response('Legacy export'))
    .mockResolvedValueOnce(Response.json({ code: 'file.not_found' }, { status: 404 }))
  const baseUrl = 'https://forms.example.test'
  const client = createWrongformClient({ baseUrl, fetch, apiKey: 'fixture-key', tenantId: 'tnt_fixture' })
  await expect(client.createResponseExport(formId, { format: 'csv' }, 'export-fixture')).resolves.toEqual({ id: exportId, status: 'queued' })
  await expect(client.responseExports(formId)).resolves.toMatchObject({ formats: ['csv'] })
  await expect(client.responseExport(exportId)).resolves.toEqual(job)
  expect(await (await client.downloadResponseExport(exportId)).text()).toBe('Response number\r\n1\r\n')
  await expect(client.responseExportLink(exportId)).rejects.toMatchObject({ code: 'http.invalid_response' })
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('idempotency-key')).toBe('export-fixture')
  expect(fetch.mock.calls[3]?.[0]).toBe(`${baseUrl}/api/v1/exports/${exportId}/content`)
  const headers = new Headers(fetch.mock.calls[3]?.[1]?.headers)
  expect(headers.get('authorization')).toBe('Bearer fixture-key')
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  expect(await (await client.downloadResponseExport(exportId)).text()).toBe('Legacy export')
  expect(fetch.mock.calls[7]?.[0]).toBe(baseUrl + relative)
  await expect(client.downloadResponseExport(exportId)).rejects.toMatchObject({ status: 404, code: 'file.not_found' })
  expect(fetch).toHaveBeenCalledTimes(9)
})

test('streams a privacy archive with live tenant authorization and supports an older server', async () => {
  const id = newId('gdr')
  const expiresAt = '2026-03-16T12:15:00Z'
  const path = `/api/v1/gdpr-requests/${id}/download?exp=42&sig=fixture`
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response('current archive'))
    .mockResolvedValueOnce(Response.json({ code: 'file.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ code: 'http.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ url: path, expiresAt }))
    .mockResolvedValueOnce(new Response('archive'))
    .mockResolvedValueOnce(Response.json({ url: path.replace(id, newId('gdr')), expiresAt }))
    .mockResolvedValueOnce(Response.json({ url: 'https://foreign.example.test' + path, expiresAt }))
  const baseUrl = 'https://forms.example.test'
  const client = createWrongformClient({ baseUrl, fetch, apiKey: 'fixture-key', tenantId: 'tnt_fixture' })
  expect(await (await client.downloadPrivacyExport(id)).text()).toBe('current archive')
  expect(fetch.mock.calls[0]?.[0]).toBe(baseUrl + `/api/v1/gdpr-requests/${id}/content`)
  await expect(client.downloadPrivacyExport(id)).rejects.toMatchObject({ code: 'file.not_found' })
  expect(await (await client.downloadPrivacyExport(id)).text()).toBe('archive')
  expect(fetch.mock.calls[3]?.[0]).toBe(baseUrl + `/api/v1/gdpr-requests/${id}/url`)
  expect(fetch.mock.calls[4]?.[0]).toBe(baseUrl + path)
  const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers)
  expect(headers.get('authorization')).toBe('Bearer fixture-key')
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  await expect(client.privacyExportLink(id)).rejects.toMatchObject({ code: 'http.invalid_response' })
  await expect(client.privacyExportLink(id)).rejects.toMatchObject({ code: 'http.invalid_response' })
  expect(fetch).toHaveBeenCalledTimes(7)
})

test.each([
  { method: 'downloadResponseDocument', path: 'documents', id: newId('doc') },
  { method: 'downloadDocumentBatch', path: 'document-batches', id: newId('dbt') },
] as const)('streams $path under the selected organization and supports older servers', async ({ method, path, id }) => {
  const baseUrl = 'https://forms.example.test'
  const resource = `/api/v1/${path}/${id}`
  const legacy = resource + '/download?exp=42&sig=fixture'
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response('current content'))
    .mockResolvedValueOnce(Response.json({ code: 'file.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ code: 'http.not_found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ url: legacy, expiresAt: '2026-03-16T12:15:00Z' }))
    .mockResolvedValueOnce(new Response('legacy content'))
  const client = createWrongformClient({ baseUrl, fetch, tenantId: 'tnt_fixture' })
  expect(await (await client[method](id)).text()).toBe('current content')
  await expect(client[method](id)).rejects.toMatchObject({ code: 'file.not_found' })
  expect(await (await client[method](id)).text()).toBe('legacy content')
  expect(fetch.mock.calls.map(([target]) => target)).toEqual([
    ...Array.from({ length: 3 }, () => baseUrl + resource + '/content'), baseUrl + resource + '/url', baseUrl + legacy,
  ])
  for (const [, init] of fetch.mock.calls) expect(new Headers(init?.headers).get('x-wf-tenant')).toBe('tnt_fixture')
})

test('creates, reads and pauses an export schedule with the active tenant and revision', async () => {
  const formId = newId('frm')
  const id = newId('esc')
  const user = newId('usr')
  const when = '2026-03-16T12:15:00Z'
  const input = { name: 'Daily results', cron: '30 9 * * *', timeZone: 'Europe/Tallinn',
    format: 'xlsx' as const, query: { columns: ['number' as const] }, recipientIds: [user] }
  const record = { ...input, id, formId, enabled: true, nextAt: when, lastRunAt: null, lastFailureCode: null,
    lastQueuedCount: null, revision: 1, createdAt: when, updatedAt: when }
  const paused = { ...record, enabled: false, nextAt: null, revision: 2 }
  const directory = { items: [{ id: user, name: 'Ada Review' }], nextCursor: null }
  const etag = '"' + 'a'.repeat(64) + '"'
  const updatedTag = '"' + 'b'.repeat(64) + '"'
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(directory))
    .mockResolvedValueOnce(Response.json(record, { status: 201, headers: { etag } }))
    .mockResolvedValueOnce(Response.json({ items: [record], nextCursor: null }))
    .mockResolvedValueOnce(Response.json(record, { headers: { etag } }))
    .mockResolvedValueOnce(Response.json(paused, { headers: { etag: updatedTag } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const signal = new AbortController().signal
  const collection = `/api/v1/forms/${formId}/export-schedules`
  await expect(client.exportScheduleRecipients(formId, 'Ada Review', 'recipient-page', signal)).resolves.toEqual(directory)
  await expect(client.createExportSchedule(formId, input, 'schedule-fixture', signal)).resolves.toEqual({ value: record, etag })
  await expect(client.exportSchedules(formId, 'schedule-page', signal)).resolves.toEqual({ items: [record], nextCursor: null })
  await expect(client.exportSchedule(formId, id, signal)).resolves.toEqual({ value: record, etag })
  await expect(client.updateExportSchedule(formId, id, { enabled: false }, etag, signal)).resolves.toEqual({ value: paused, etag: updatedTag })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `${collection}/recipients?q=Ada+Review&cursor=recipient-page`, collection, `${collection}?cursor=schedule-page`, `${collection}/${id}`, `${collection}/${id}`,
  ])
  const headers = fetch.mock.calls.map(([, request]) => new Headers(request?.headers))
  expect(headers[1]?.get('idempotency-key')).toBe('schedule-fixture')
  expect(headers[4]?.get('if-match')).toBe(etag)
  expect(headers[4]?.get('x-wf-csrf')).toBe('csrf-fixture')
  for (const [, request] of fetch.mock.calls) expect(request?.signal).toBe(signal)
})

test('loads the response revision and uses it to update metadata in the active tenant', async () => {
  const id = newId('sub')
  const formId = newId('frm')
  const versionId = newId('fv')
  const when = '2026-03-16T12:15:00Z'
  const etag = '"' + 'a'.repeat(64) + '"'
  const next = '"' + 'b'.repeat(64) + '"'
  const detail = { id, formId, versionId, version: 1, number: 2, status: 'new', createdAt: when, updatedAt: when,
    assigneeId: null, tags: [], respondentEmail: null, meta: {}, values: { title: 'Request' }, files: [], events: [],
    nextEventCursor: null, publication: { id: versionId, version: 1, schema: emptySchema('en'), pluginLock: {} } }
  const metadata = { id, status: 'in_review', assigneeId: null, tags: ['Review'], updatedAt: when }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(detail, { headers: { etag } }))
    .mockResolvedValueOnce(Response.json(metadata, { headers: { etag: next } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  await expect(client.submissionRevision(id)).resolves.toEqual({ value: detail, etag })
  const patch = { status: 'in_review', tags: ['Review'] }
  await expect(client.updateSubmissionMetadata(id, patch, etag)).resolves.toEqual({ value: metadata, etag: next })
  const [url, options] = fetch.mock.calls[1] ?? []
  expect(url).toBe(`/api/v1/submissions/${id}`)
  expect(options).toMatchObject({ method: 'PATCH', body: JSON.stringify(patch) })
  const headers = new Headers(options?.headers)
  expect(headers.get('if-match')).toBe(etag)
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  expect(headers.get('x-wf-csrf')).toBe('csrf-fixture')
})

test('previews response analysis with the tenant and response revision headers', async () => {
  const id = newId('sub')
  const etag = '"' + 'a'.repeat(64) + '"'
  const result = { kind: 'classification', data: { key: 'billing', confidence: 0.94 } }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(result))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const probe = { kind: 'classification' } as const
  await expect(client.previewSubmissionAnalysis(id, probe, etag)).resolves.toEqual(result)
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe(`/api/v1/submissions/${id}/ai/preview`)
  expect(options).toMatchObject({ method: 'POST', body: JSON.stringify(probe) })
  const headers = new Headers(options?.headers)
  expect(headers.get('if-match')).toBe(etag)
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  expect(headers.get('x-wf-csrf')).toBe('csrf-fixture')
})

test('adds a note to the current tenant’s response with a stable idempotency key', async () => {
  const id = newId('sub')
  const receipt = { id: newId('evt'), createdAt: '2026-03-16T12:15:00Z' }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(receipt, { status: 201 }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const input = { text: 'Follow up with the requester.' }
  const signal = new AbortController().signal
  await expect(client.addSubmissionNote(id, input, 'first-note', signal)).resolves.toEqual(receipt)
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe(`/api/v1/submissions/${id}/notes`)
  expect(options).toMatchObject({ method: 'POST', body: JSON.stringify(input), signal })
  const headers = new Headers(options?.headers)
  expect(headers.get('idempotency-key')).toBe('first-note')
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
  expect(headers.get('x-wf-csrf')).toBe('csrf-fixture')
})

test('submits edited values and metadata with the original response revision', async () => {
  const id = newId('sub')
  const metadata = { id, status: 'new', tags: [], assigneeId: null, updatedAt: '2026-03-16T12:15:00Z' }
  const etag = '"' + 'a'.repeat(64) + '"'
  const updatedTag = '"' + 'b'.repeat(64) + '"'
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(metadata, { headers: { etag: updatedTag } }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const input = { values: { original: 'Corrected', clear: null }, tags: ['Reviewed'] }
  await expect(client.updateSubmission(id, input, etag)).resolves.toEqual({ value: metadata, etag: updatedTag })
  const [url, options] = fetch.mock.calls[0] ?? []
  expect(url).toBe(`/api/v1/submissions/${id}`)
  expect(options).toMatchObject({ method: 'PATCH', body: JSON.stringify(input) })
  expect(new Headers(options?.headers).get('if-match')).toBe(etag)
})

test('sends response edit proof in a header and saves against the returned revision', async () => {
  const etag = '"' + 'a'.repeat(64) + '"'
  const next = '"' + 'b'.repeat(64) + '"'
  const updatedAt = '2026-03-16T12:15:00Z'
  const context = {
    form: { id: newId('frm'), versionId: newId('fv'), version: 1, title: 'Response', schema: emptySchema('en') },
    session: { id: newId('rs'), nowAnchor: updatedAt, locale: 'en', timezone: 'UTC' },
    values: { answer: 'Before' }, lockedKeys: [], linkContext: { prefill: {}, url: {} },
    verified: {}, plugins: [], expiresAt: '2026-03-16T15:15:00Z',
  }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(context, { headers: { etag } }))
    .mockResolvedValueOnce(Response.json({ updatedAt }, { headers: { etag: next } }))
  const client = createRespondentClient({ fetch })
  const token = 'sample+link'
  const original = await client.readEdit(token)
  expect(original).toMatchObject({ etag, value: context })
  await expect(client.saveEdit(token, { answer: 'After' }, original.etag)).resolves.toEqual({ etag: next, value: { updatedAt } })
  expect(fetch.mock.calls.map(([url, init]) => {
    const headers = new Headers(init?.headers)
    return [url, init?.method, init?.credentials, headers.get('authorization'), headers.get('if-match')]
  })).toEqual([
    ['/api/public/v1/response-edit', 'GET', 'omit', 'Bearer ' + token, null],
    ['/api/public/v1/response-edit', 'PUT', 'omit', 'Bearer ' + token, etag],
  ])
  expect(fetch.mock.calls[1]?.[1]?.body).toBe(JSON.stringify({ values: { answer: 'After' } }))
})

test('reviews a privacy erasure and confirms the same revision with tenant and session headers', async () => {
  const id = newId('gdr')
  const etag = '"' + 'e'.repeat(64) + '"'
  const scope = { count: 2, resume: false }
  const task = { id, status: 'processing', kind: 'erase', createdAt: '2026-03-16T12:15:00Z', completedAt: null }
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(scope, { headers: { etag } }))
    .mockResolvedValueOnce(Response.json(task, { status: 202 }))
  const client = createWrongformClient({ fetch, tenantId: 'tnt_fixture', csrfToken: () => 'csrf-fixture' })
  const review = await client.privacyErasureScope(id)
  expect(review).toEqual({ value: scope, etag })
  await expect(client.approvePrivacyErasure(id, review.etag)).resolves.toEqual(task)
  expect(fetch.mock.calls.map(([url, request]) => [url, request?.method])).toEqual([
    ['/api/v1/gdpr-requests/' + id + '/erase-scope', 'GET'],
    ['/api/v1/gdpr-requests/' + id + '/erase', 'POST'],
  ])
  const headers = new Headers(fetch.mock.calls[1]?.[1]?.headers)
  expect(headers.get('if-match')).toBe(etag)
  expect(headers.get('x-wf-csrf')).toBe('csrf-fixture')
  expect(headers.get('x-wf-tenant')).toBe('tnt_fixture')
})


test('loads the respondent receipt PDF with its session credential only on the matching signed route', async () => {
  const sessionId = 'rs_' + '1'.repeat(26)
  const submissionId = 'sub_' + '2'.repeat(26)
  const status = `/api/public/v1/sessions/${sessionId}/receipts/${submissionId}/document`
  const download = status + '/download?exp=1800000000&sig=receipt-proof'
  const fetch = vi.fn<typeof globalThis.fetch>(async url => url === status
    ? Response.json({ status: 'ready', expiresAt: '2027-01-15T08:00:00Z', filename: 'receipt.pdf', url: download })
    : new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }))
  const client = createRespondentClient({ fetch })
  expect(await client.receiptDocument(sessionId, 'session-token', submissionId)).toMatchObject({ status: 'ready', url: download })
  const response = await client.downloadReceiptDocument(sessionId, 'session-token', submissionId, download)
  expect(await response.text()).toBe('%PDF-1.7')
  expect(fetch.mock.calls.map(([url, request]) => [url, new Headers(request?.headers).get('authorization'), request?.credentials]))
    .toEqual([[status, 'Bearer session-token', 'omit'], [download, 'Bearer session-token', 'omit']])
  await expect(client.downloadReceiptDocument(sessionId, 'session-token', submissionId, 'https://other.example.test' + download)).rejects.toMatchObject({ code: 'http.invalid_response' })
  await expect(client.downloadReceiptDocument(sessionId, 'session-token', submissionId, download + '&sig=duplicate')).rejects.toMatchObject({ code: 'http.invalid_response' })
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('negotiates a header grant and downloads a receipt without proof in the HTTP address', async () => {
  const sessionId = 'rs_' + '1'.repeat(26)
  const submissionId = 'sub_' + '2'.repeat(26)
  const status = `/api/public/v1/sessions/${sessionId}/receipts/${submissionId}/document`
  const path = status + '/download'
  const grant = 'exp=1800000000&sig=receipt-proof'
  const fetch = vi.fn<typeof globalThis.fetch>(async url => url === status
    ? Response.json({ status: 'ready', expiresAt: '2027-01-15T08:00:00Z', filename: 'receipt.pdf', url: path + '#' + grant })
    : new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }))
  const client = createRespondentClient({ fetch })
  const result = await client.receiptDocument(sessionId, 'session-token', submissionId)
  if (result.status !== 'ready') expect.unreachable('Expected a ready PDF')
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('x-wf-receipt-transport')).toBe('header')
  expect(await (await client.downloadReceiptDocument(sessionId, 'session-token', submissionId, result.url)).text()).toBe('%PDF-1.7')
  expect(fetch.mock.calls[1]?.[0]).toBe(path)
  const headers = new Headers(fetch.mock.calls[1]?.[1]?.headers)
  expect(headers.get('authorization')).toBe('Bearer session-token')
  expect(headers.get('x-wf-receipt-grant')).toBe(grant)
  await expect(client.downloadReceiptDocument(sessionId, 'session-token', submissionId, result.url + '&sig=duplicate'))
    .rejects.toMatchObject({ code: 'http.invalid_response' })
  expect(fetch).toHaveBeenCalledTimes(2)
})
