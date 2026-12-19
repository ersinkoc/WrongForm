import { v } from '@oxog/vld'
import { createRuntimeRegistry } from '@wrongform/renderer'
import { createRespondentClient } from '@wrongform/sdk/respondent'
import { Input } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { registerPublishedRuntime } from './published-form.js'
import { beginResponseEdit, ResponseCorrectionAccess, ResponseEditShell } from './response-edit.js'

vi.mock('./published-form.js', () => ({ registerPublishedRuntime: vi.fn() }))

const id = 'nd_' + '1'.repeat(26)
const when = '2026-03-16T12:15:00Z'
const schema = {
  schemaVersion: 1,
  settings: { defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
    limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
  pages: [{ id: 'pg_' + '1'.repeat(26), children: [id] }],
  nodes: { [id]: { id, kind: 'field', type: 'sample/input', typeVersion: 1, props: {}, layout: { span: 12 }, key: 'title', label: { en: 'Request title' }, logic: { required: true } } },
  variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: true } },
}

function mockPublishedRuntime() {
  vi.mocked(registerPublishedRuntime).mockImplementation(async () => createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Text' } })
    context.fields.registerRenderer('input', ({ control, state, ids, value, onBlur, onChange }) => <Input {...control}
      id={ids.input} aria-labelledby={ids.label} value={typeof value === 'string' ? value : ''}
      readOnly={state.readonly} onBlur={onBlur} onChange={event => onChange(event.currentTarget.value)} />)
  } }]))
}

const etag = (letter: string) => '"' + letter.repeat(64) + '"'
const context = {
  form: { id: 'frm_' + '1'.repeat(26), title: 'Request', version: 1, versionId: 'fv_' + '1'.repeat(26), schema },
  session: { id: 'rs_' + '1'.repeat(26), locale: 'en', nowAnchor: when, timezone: 'UTC' },
  lockedKeys: [], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [], expiresAt: '2026-03-17T12:15:00Z',
}

test('loads a newer response after a stale save and shows successful revisioned editing', async () => {
  mockPublishedRuntime()
  let reads = 0
  const requests: { body: unknown; etag: string | null }[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    if (init?.method === 'GET') {
      reads++
      const title = reads === 1 ? 'Initial copy' : 'Newer copy'
      return Response.json({ ...context, values: { title } }, { headers: { etag: etag(reads === 1 ? 'a' : 'b') } })
    }
    requests.push({ body: JSON.parse(String(init?.body)), etag: new Headers(init?.headers).get('if-match') })
    if (requests.length === 1) return Response.json({ code: 'validation.failed',
      issues: [{ code: 'fixture.required', path: ['title'], message: 'Enter the request title.' }] }, { status: 422 })
    if (requests.length === 2) return Response.json({ code: 'conflict.stale' }, { status: 409 })
    return Response.json({ updatedAt: when }, { headers: { etag: etag('c') } })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const token = 'a'.repeat(42) + 'A'
  try {
    const started = beginResponseEdit(token)
    flushSync(() => root.render(<ResponseEditShell token={token} started={started} />))
    const field = page.getByRole('textbox', { name: 'Request title' })
    const save = page.getByRole('button', { name: 'Save changes' })
    await expect.element(field).toHaveValue('Initial copy')
    await expect.element(save).toBeDisabled()
    await field.fill('')
    await save.click()
    await expect.element(page.getByText('Enter the request title.', { exact: true })).toBeVisible()
    await expect.element(field).toHaveFocus()
    await field.fill('First change')
    await save.click()
    const alert = page.getByRole('alert')
    await expect.element(alert).toHaveTextContent('The response has changed since you opened it.')
    await expect.element(alert).toHaveFocus()
    await expect.element(save).toBeDisabled()
    await userEvent.tab()
    await expect.element(page.getByRole('button', { name: 'Load the latest response' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(field).toHaveValue('Newer copy')
    await field.fill('Confirmed change')
    await save.click()
    await expect.element(page.getByText('Response saved.', { exact: true })).toBeVisible()
    await expect.element(save).toBeDisabled()
    expect(requests).toEqual([
      { etag: etag('a'), body: { values: { title: '' } } },
      { etag: etag('a'), body: { values: { title: 'First change' } } },
      { etag: etag('b'), body: { values: { title: 'Confirmed change' } } },
    ])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('validates editing values with their revision and ignores an older answer after retry', async () => {
  mockPublishedRuntime()
  const validatorId = 'sample/eligible'
  const publication = { ...schema, nodes: { [id]: { ...schema.nodes[id], validations: [{ id: validatorId,
    params: { candidate: { $expr: 'title' } }, message: { en: 'Use an eligible title.' } }] } } }
  let finishOld = () => {}
  const olderResult = new Promise<void>(resolve => { finishOld = resolve })
  const checks: { candidate: string; tag: string | null; signal: AbortSignal | null | undefined }[] = []
  const writes: unknown[] = []
  let unavailable = true
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    if (init?.method === 'GET') return Response.json({ ...context, form: { ...context.form, schema: publication },
      values: { title: '' }, remoteValidators: [validatorId] }, { headers: { etag: etag('a') } })
    const body = v.strictObject({ values: v.strictObject({ title: v.string() }), path: v.array(v.string()).exactOptional(),
      validatorId: v.string().exactOptional() }).parse(JSON.parse(String(init?.body)))
    if (init?.method === 'PUT') {
      writes.push(body)
      return Response.json({ updatedAt: when }, { headers: { etag: etag('b') } })
    }
    expect(body).toMatchObject({ validatorId, path: ['title'] })
    const candidate = body.values.title
    checks.push({ candidate, tag: new Headers(init?.headers).get('if-match'), signal: init?.signal })
    if (unavailable) {
      unavailable = false
      return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    }
    if (candidate === 'Older') await olderResult
    return Response.json({ status: 'done', valid: candidate !== 'Older', data: null })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const token = 'a'.repeat(43)
  try {
    const started = beginResponseEdit(token)
    flushSync(() => root.render(<ResponseEditShell token={token} started={started} />))
    const field = page.getByRole('textbox', { name: 'Request title' })
    await field.fill('Older')
    await expect.element(page.getByText('The answer could not be checked.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Try checking again', exact: true }).click()
    await expect.poll(() => checks.length).toBe(2)
    await field.fill('Current')
    await expect.poll(() => checks.length).toBe(3)
    expect(checks[1]?.signal?.aborted).toBe(true)
    finishOld()
    await expect.element(page.getByText('Checking answer…', { exact: true })).not.toBeInTheDocument()
    await expect.element(page.getByText('Use an eligible title.', { exact: true })).not.toBeInTheDocument()
    await expect.element(field).toHaveValue('Current')
    expect(writes).toEqual([])
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByText('Response saved.', { exact: true })).toBeVisible()
    expect(writes).toEqual([{ values: { title: 'Current' } }])
    expect(checks.slice(0, 3).map(({ candidate, tag }) => [candidate, tag])).toEqual([
      ['Older', etag('a')], ['Older', etag('a')], ['Current', etag('a')],
    ])
  } finally { finishOld(); root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('preserves scoped correction answers through a keyboard retry and focuses the receipt', async () => {
  mockPublishedRuntime()
  const outside = 'nd_' + '2'.repeat(26)
  const skipped = 'nd_' + '3'.repeat(26)
  const start = 'pg_' + '1'.repeat(26)
  const middle = 'pg_' + '2'.repeat(26)
  const end = 'pg_' + '3'.repeat(26)
  const fieldNode = schema.nodes[id]
  const publication = {
    ...schema, settings: { ...schema.settings, mode: 'wizard', locales: ['en', 'ar'] },
    pages: [{ id: start, children: [id], next: [{ when: 'true', goto: end }] },
      { id: middle, children: [skipped] }, { id: end, children: [outside] }],
    nodes: { [id]: fieldNode, [outside]: { ...fieldNode, id: outside, key: 'outside', label: { en: 'Reference' } },
      [skipped]: { ...fieldNode, id: skipped, key: 'skipped', label: { en: 'Skipped answer' } } },
  }
  const writes: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    if (init?.method === 'GET') return Response.json({ ...context, form: { ...context.form, schema: publication },
      session: { ...context.session, locale: 'ar' },
      values: { title: 'Before', outside: 'Keep', skipped: 'Excluded' },
      correction: { note: 'Please update the title.', fieldKeys: ['title'] } }, { headers: { etag: etag('a') } })
    writes.push({ body: JSON.parse(String(init?.body)), etag: new Headers(init?.headers).get('if-match') })
    if (writes.length === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    return Response.json({ updatedAt: when }, { headers: { etag: etag('b') } })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const token = 'a'.repeat(43)
  try {
    const started = beginResponseEdit(token)
    flushSync(() => root.render(<ResponseEditShell token={token} started={started} />))
    await expect.element(page.getByText('Please update the title.', { exact: true })).toBeVisible()
    const reference = page.getByRole('textbox', { name: 'Reference' })
    await expect.element(reference).toHaveValue('Keep')
    await expect.element(reference).toHaveAttribute('readonly')
    await expect.element(page.getByRole('textbox', { name: 'Skipped answer' })).not.toBeInTheDocument()
    const field = page.getByRole('textbox', { name: 'Request title' })
    const save = page.getByRole('button', { name: 'Save changes', exact: true })
    await field.fill('After')
    await save.click()
    const alert = page.getByRole('alert')
    await expect.element(alert).toHaveTextContent('The response could not be saved.')
    await expect.element(alert).toHaveFocus()
    await expect.element(field).toHaveValue('After')
    expect(writes).toEqual([{ body: { values: { title: 'After' } }, etag: etag('a') }])

    await userEvent.tab()
    await expect.element(save).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('heading', { name: 'Correction saved.' })).toHaveFocus()
    await expect.element(page.getByRole('main')).toHaveAttribute('lang', 'ar')
    await expect.element(page.getByRole('main')).toHaveAttribute('dir', 'rtl')
    await expect.element(save).not.toBeInTheDocument()
    expect(writes).toEqual([{ body: { values: { title: 'After' } }, etag: etag('a') },
      { body: { values: { title: 'After' } }, etag: etag('a') }])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('offers recovery after an expired email proof and requests it with the locator alone', async () => {
  const locator = 'a'.repeat(42) + 'A'
  const token = locator + '.' + 'b'.repeat(42) + 'A'
  const attempted: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = new URL(String(url), window.location.origin).pathname
    attempted.push([path, new Headers(init?.headers).get('authorization')])
    if (path.endsWith('/authorize')) return Response.json({ code: 'auth.unauthenticated' }, { status: 401 })
    return new Response(null, { status: 204 })
  }))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<ResponseCorrectionAccess token={token} mode="authorize" />))
    await expect.element(page.getByRole('heading', { name: 'Correct your response' })).toBeVisible()
    expect(attempted).toEqual([])
    await page.getByRole('button', { name: 'Open editor' }).click()
    await page.getByRole('button', { name: 'Send new link' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('If the request is still open, check your email for a new link.')
    expect(attempted).toEqual([
      ['/api/public/v1/response-edit/authorize', 'Bearer ' + token],
      ['/api/public/v1/response-edit/refresh', 'Bearer ' + locator],
    ])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('accepts the replacement editor credential from the email exchange', async () => {
  const locator = 'a'.repeat(42) + 'A'
  const proof = locator + '.' + 'b'.repeat(42) + 'A'
  const editToken = locator + '.' + 'c'.repeat(42) + 'A'
  const fetcher = vi.fn<typeof globalThis.fetch>(async () => Response.json({ editToken }))
  await expect(createRespondentClient({ fetch: fetcher }).authorizeCorrection(proof)).resolves.toBe(editToken)
  expect(fetcher.mock.calls[0]?.[0]).toBe('/api/public/v1/response-edit/authorize')
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer ' + proof)
})
