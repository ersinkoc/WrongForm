import { v } from '@oxog/vld'
import { createRuntimeRegistry } from '@wrongform/renderer'
import { Input } from '@wrongform/ui'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { registerPublishedRuntime } from './published-form.js'
import { beginResponseEdit, ResponseEditShell } from './response-edit.js'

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

test('loads a newer response after a stale save and shows successful revisioned editing', async () => {
  vi.mocked(registerPublishedRuntime).mockImplementation(async () => createRuntimeRegistry([{ pluginId: 'sample', setup(context) {
    context.fields.register({ name: 'input', kind: 'field', version: 1, category: 'basic', icon: 'text', label: { en: 'Input' },
      propsSchema: v.strictObject({}), defaultProps: {}, valueSchema: () => v.string().nullable(), exprType: 'string', ai: { description: 'Text' } })
    context.fields.registerRenderer('input', ({ control, state, ids, value, onBlur, onChange }) => <Input {...control}
      id={ids.input} aria-labelledby={ids.label} value={typeof value === 'string' ? value : ''}
      readOnly={state.readonly} onBlur={onBlur} onChange={event => onChange(event.currentTarget.value)} />)
  } }]))
  const etag = (letter: string) => '"' + letter.repeat(64) + '"'
  const context = {
    form: { id: 'frm_' + '1'.repeat(26), title: 'Request', version: 1, versionId: 'fv_' + '1'.repeat(26), schema },
    session: { id: 'rs_' + '1'.repeat(26), locale: 'en', nowAnchor: when, timezone: 'UTC' },
    lockedKeys: [], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [], expiresAt: '2026-03-17T12:15:00Z',
  }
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
    await expect.element(page.getByRole('alert')).toHaveTextContent('The response has changed since you opened it.')
    await expect.element(save).toBeDisabled()
    await page.getByRole('button', { name: 'Load the latest response' }).click()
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
