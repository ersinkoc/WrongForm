import { I18nProvider } from '@oxog/i18n-react'
import { v } from '@oxog/vld'
import { createRuntimeRegistry } from '@wrongform/renderer'
import { Input } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { loadSubmissionRuntime } from '../forms/builder-modules.js'
import { ResponseValues } from './response-values.js'

vi.mock('../forms/builder-modules.js', () => ({ loadSubmissionRuntime: vi.fn() }))

const formId = 'frm_' + '1'.repeat(26)
const versionId = 'fv_' + '1'.repeat(26)
const id = 'sub_' + '1'.repeat(26)
const nodeId = 'nd_' + '1'.repeat(26)
const lockedId = 'nd_' + '2'.repeat(26)
const when = '2026-03-16T12:15:00Z'
const text = { kind: 'field', type: 'sample/input', typeVersion: 1, props: {}, layout: { span: 12 } }
const schema = {
  schemaVersion: 1,
  settings: { defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
    limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
  pages: [{ id: 'pg_' + '1'.repeat(26), children: [nodeId, lockedId] }],
  nodes: { [nodeId]: { ...text, id: nodeId, key: 'title', label: { en: 'Request title' } },
    [lockedId]: { ...text, id: lockedId, key: 'location', label: { en: 'Origin' } } },
  variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

function mockTextRuntime() {
  vi.mocked(loadSubmissionRuntime).mockImplementation(async () => createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Text' } })
    context.fields.registerRenderer('input', ({ control, state, ids, value, onBlur, onChange }) => <Input {...control}
      id={ids.input} aria-labelledby={ids.label} value={typeof value === 'string' ? value : ''}
      readOnly={state.readonly} onBlur={onBlur} onChange={event => onChange(event.currentTarget.value)} />)
  } }]))
}

test('shows published controls, keeps locked values read only and displays server issues before saving', async () => {
  mockTextRuntime()
  const etag = '"' + 'a'.repeat(64) + '"'
  const context = { form: { id: formId, title: 'Request', version: 1, versionId, schema },
    session: { id: 'rs_' + '1'.repeat(26), locale: 'en', nowAnchor: when, timezone: 'UTC' },
    values: { title: 'Original request', location: 'Fixed' }, lockedKeys: ['location'], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [] }
  const saved = vi.fn()
  const requests: { body: unknown; tag: string | null }[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (_path, request) => {
    if (request?.method !== 'PATCH') return Response.json(context, { headers: { etag } })
    requests.push({ body: JSON.parse(String(request.body)), tag: new Headers(request.headers).get('if-match') })
    if (requests.length === 1) return Response.json({ code: 'validation.failed', issues: [
      { path: ['title'], code: 'fixture.invalid', message: 'Enter a clear title.' },
    ] }, { status: 422 })
    return Response.json({ id, status: 'new', assigneeId: null, tags: [], updatedAt: when }, { headers: { etag } })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ResponseValues id={id} onSaved={saved} /></ApiProvider></I18nProvider>))
    const title = page.getByRole('textbox', { name: 'Request title' })
    const submit = page.getByRole('button', { name: 'Save changes' })
    await expect.element(title).toHaveValue('Original request')
    await expect.element(page.getByRole('textbox', { name: 'Origin' })).toHaveAttribute('readonly')
    await expect.element(submit).toBeDisabled()
    await title.fill('Incomplete')
    await submit.click()
    await expect.element(page.getByText('Enter a clear title.', { exact: true })).toBeVisible()
    await expect.element(title).toHaveFocus()
    await title.fill('Corrected request')
    await submit.click()
    await expect.poll(() => saved.mock.calls.length).toBe(1)
    expect(requests).toEqual([
      { body: { values: { title: 'Incomplete' } }, tag: etag },
      { body: { values: { title: 'Corrected request' } }, tag: etag },
    ])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test.each([true, false])('opens an extraction review only at the analyzed revision (%s)', async current => {
  await page.viewport(390, 844)
  mockTextRuntime()
  const etag = '"' + 'a'.repeat(64) + '"'
  const hidden = 'nd_' + '3'.repeat(26)
  const published = { ...schema, pages: schema.pages.map(publishedPage => ({ ...publishedPage, children: [nodeId, lockedId, hidden] })),
    nodes: { ...schema.nodes, [hidden]: { ...text, id: hidden, key: 'secret', logic: { visible: 'false' } } } }
  const context = { form: { id: formId, title: 'Request', version: 1, versionId, schema: published },
    session: { id: 'rs_' + '1'.repeat(26), locale: 'en', nowAnchor: when, timezone: 'UTC' },
    values: { title: 'Original request', location: 'Fixed' }, lockedKeys: ['location'], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [] }
  const requests: { body: unknown; tag: string | null }[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_path, request) => {
    if (request?.method !== 'PATCH') return Response.json(context, { headers: { etag } })
    requests.push({ body: JSON.parse(String(request.body)), tag: new Headers(request.headers).get('if-match') })
    return Response.json({ id, status: 'new', assigneeId: null, tags: [], updatedAt: when }, { headers: { etag } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const saved = vi.fn()
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ResponseValues id={id} onSaved={saved}
      review={{ etag: current ? etag : '"' + 'b'.repeat(64) + '"', values: { title: 'Extracted request', location: 'Incorrect', secret: 'Hidden' } }} />
    </ApiProvider></I18nProvider>))
    const title = page.getByRole('textbox', { name: 'Request title' })
    const submit = page.getByRole('button', { name: 'Save changes' })
    await expect.element(title).toHaveValue(current ? 'Extracted request' : 'Original request')
    await expect.element(page.getByRole('textbox', { name: 'Origin' })).toHaveValue('Fixed')
    expect(requests).toEqual([])
    if (current) {
      await expect.element(page.getByText('Review the suggested values in the form, then save your changes.')).toBeVisible()
      await submit.click()
      await expect.poll(() => saved.mock.calls.length).toBe(1)
      expect(requests).toEqual([{ body: { values: { title: 'Extracted request' } }, tag: etag }])
    } else {
      await expect.element(page.getByText('The response has changed. Run document analysis again for the current version.')).toBeVisible()
      await expect.element(submit).toBeDisabled()
    }
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('retries option search, aborts the older query and saves the selected value', async () => {
  const etag = '"' + 'b'.repeat(64) + '"'
  const source = { kind: 'dataset', datasetKey: 'offices', valueColumn: 'code', labelColumn: 'name' }
  const datasetForm = { ...schema, pages: schema.pages.map(publishedPage => ({ ...publishedPage, children: [nodeId] })),
    nodes: { [nodeId]: { ...text, id: nodeId, key: 'office', label: { en: 'Office' }, props: { optionsSource: source } } } }
  vi.mocked(loadSubmissionRuntime).mockImplementation(async () => createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Office' },
      propsSchema: v.strictObject({ optionsSource: v.unknown().exactOptional() }), defaultProps: {},
      valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Office' } })
    context.fields.registerRenderer('input', ({ control, state, ids, value, searchDatasetOptions, onChange }) => <>
      <Input {...control} id={ids.input} aria-labelledby={ids.label} readOnly={state.readonly}
        onChange={event => searchDatasetOptions?.(event.currentTarget.value)} />
      {state.options?.map(option => <button key={option.value} type="button" aria-pressed={option.value === value}
        onClick={() => onChange(option.value)}>{option.label.en}</button>)}
    </>)
  } }]))
  const context = { form: { id: formId, title: 'Request', version: 1, versionId, schema: datasetForm },
    session: { id: 'rs_' + '1'.repeat(26), locale: 'en', nowAnchor: when, timezone: 'UTC' },
    values: { office: 'ank' }, lockedKeys: [], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [] }
  const saved = vi.fn()
  const queries: string[] = []
  const patches: unknown[] = []
  let previousSearch: AbortSignal | null | undefined
  const ankara = { value: 'ank', label: { en: 'Ankara' } }
  const fetch = vi.fn<typeof globalThis.fetch>(async (_path, request) => {
    if (request?.method === 'GET') return Response.json(context, { headers: { etag } })
    expect(new Headers(request?.headers).get('if-match')).toBe(etag)
    const body = JSON.parse(String(request?.body))
    if (request?.method === 'PATCH') {
      patches.push(body)
      return Response.json({ id, status: 'new', assigneeId: null, tags: [], updatedAt: when }, { headers: { etag } })
    }
    const input = v.object({ q: v.string(), path: v.array(v.string()), values: v.record(v.unknown()) }).parse(body)
    expect(input.path).toEqual(['office'])
    queries.push(input.q)
    if (input.q === 'slow') {
      previousSearch = request?.signal
      return new Promise<Response>(resolve => previousSearch?.addEventListener('abort', () => resolve(Response.json([])), { once: true }))
    }
    if (queries.length === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    return Response.json(input.q === 'tall' ? [ankara, { value: 'tll', label: { en: 'Tallinn' } }] : [ankara])
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ResponseValues id={id} onSaved={saved} /></ApiProvider></I18nProvider>))
    await page.getByRole('button', { name: 'Try loading options again' }).click()
    await expect.element(page.getByRole('button', { name: 'Ankara' })).toHaveAttribute('aria-pressed', 'true')
    const office = page.getByRole('textbox', { name: 'Office' })
    await office.fill('slow')
    await expect.poll(() => queries.at(-1)).toBe('slow')
    await office.fill('tall')
    await page.getByRole('button', { name: 'Tallinn' }).click()
    expect(previousSearch?.aborted).toBe(true)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.poll(() => saved.mock.calls.length).toBe(1)
    expect(patches).toEqual([{ values: { office: 'tll' } }])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
