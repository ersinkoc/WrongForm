import { I18nProvider } from '@oxog/i18n-react'
import type { PdfOverlayDraft } from '@wrongform/plugin-sdk/client'
import type { AccountProfile, FormSchema } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { loadPdfOverlayEditor } from '../builder-modules.js'
import { OverlayWorkspace } from './overlay-workspace.js'

vi.mock(import('../builder-modules.js'), { spy: true })

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: [], workspaces: { workspace: ['documents:manage'] } },
}
const formPath = '/api/v1/forms/frm_01M96AJ50E0RPA5YPNEPKYMAKG'
const sourcesPath = formPath + '/draft/pdf-sources'
const templatesPath = '/api/v1/document-templates'
const form = {
  id: 'frm_01M96AJ50E0RPA5YPNEPKYMAKG', workspaceId: 'workspace', title: 'Application form', slug: 'application', status: 'draft',
  draftRev: 0, currentVersionId: null, themeId: null, createdBy: 'editor', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
}
const source = { fileId: 'fil_01M96AJ50E0RPA5YPNEPKYMAKG', name: 'Application.pdf', mime: 'application/pdf', size: 800, status: 'clean' }
const uploaded = { ...source, fileId: 'fil_01M96AJ50E0RPA5YPNEPKYMAKH', name: 'Record.pdf', status: 'quarantined' }
const inspection = {
  pages: [{ index: 0, widthPt: 595, heightPt: 842 }, { index: 1, widthPt: 842, heightPt: 595 }],
  fields: [{ name: 'ApplicantName', kind: 'text', readOnly: false, suggestedKey: 'name' }],
}
const bitmap = document.createElement('canvas')
bitmap.width = 1
bitmap.height = 1
const png = await new Promise<Blob>((resolve, reject) => {
  bitmap.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('Could not create fixture PNG')) })
})

test('opens private source pages and fillable fields, then waits for a new upload to become clean', async () => {
  const priorUrl = location.href
  let scanned = false
  let details = 0
  const rasterRequests: string[] = []
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === templatesPath) return Response.json({ items: [], nextCursor: null })
    if (path === formPath) return Response.json(form, { headers: { ETag: '"rev-0"' } })
    if (path === sourcesPath && init?.method === 'GET') return Response.json({ items: [source], nextCursor: null })
    if (path === sourcesPath && init?.method === 'POST') {
      expect(init.body).toBeInstanceOf(File)
      const headers = new Headers(init.headers)
      expect(headers.get('X-WF-Filename')).toBe('Record.pdf')
      expect(headers.get('Idempotency-Key')).toMatch(/^[a-f0-9-]{36}$/u)
      return Response.json(uploaded, { status: 201 })
    }
    if (path === sourcesPath + '/' + source.fileId) {
      details += 1
      return Response.json({ ...source, inspection })
    }
    if (path === sourcesPath + '/' + uploaded.fileId) {
      return Response.json(scanned ? { ...uploaded, status: 'clean', inspection } : { ...uploaded, inspection: null })
    }
    if (path.startsWith(sourcesPath + '/') && /\/pages\/[01]$/u.test(path)) {
      rasterRequests.push(path)
      return new Response(png, { headers: { 'Content-Type': 'image/png' } })
    }
    throw new Error('Unexpected request: ' + path)
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <OverlayWorkspace formId={form.id} back="/admin/forms/example/documents?template=previous" />
  </TenantScope></I18nProvider>))
  try {
    await expect.element(page.getByRole('link', { name: /Back to PDF designer/u }))
      .toHaveAttribute('href', '/admin/forms/example/documents?template=previous')
    await expect.element(page.getByRole('heading', { name: 'Application.pdf' })).toBeVisible()
    await expect.element(page.getByRole('img', { name: 'Page 1 of 2' })).toHaveAttribute('data-preview-width', '1')
    await page.getByText('Fillable fields', { exact: true }).click()
    await expect.element(page.getByText('ApplicantName', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Suggested form field name', { exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: 'Page', exact: true }).click()
    await page.getByRole('option', { name: '2', exact: true }).click()
    await expect.element(page.getByRole('img', { name: 'Page 2 of 2' })).toBeVisible()
    expect(details).toBe(1)
    expect(rasterRequests).toEqual([0, 1].map(index => sourcesPath + '/' + source.fileId + '/pages/' + index))

    const input = page.getByLabelText('Choose a PDF file').element()
    if (!(input instanceof HTMLInputElement)) expect.unreachable('Expected the PDF file input')
    const files = new DataTransfer()
    files.items.add(new File(['%PDF-1.7'], uploaded.name, { type: uploaded.mime }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await page.getByRole('button', { name: 'Upload PDF', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Awaiting inspection')
    await expect.poll(() => page.getByRole('img').elements().length).toBe(0)
    expect(rasterRequests).toHaveLength(2)
    scanned = true
    await page.getByRole('button', { name: 'Refresh status' }).click()
    await expect.element(page.getByRole('img', { name: 'Page 1 of 2' })).toBeVisible()
    expect(rasterRequests.at(-1)).toBe(sourcesPath + '/' + uploaded.fileId + '/pages/0')

    await page.getByRole('combobox', { name: 'Source PDF' }).click()
    await page.getByRole('option', { name: source.name }).click()
    await expect.element(page.getByRole('heading', { name: source.name })).toBeVisible()
  } finally { root.unmount(); host.remove(); history.replaceState(null, '', priorUrl); vi.unstubAllGlobals() }
})


test('reopens the last published layout for its own form and guards leaving dirty edits', async () => {
  const priorUrl = location.href
  const file = { ...uploaded, status: 'clean' }
  const first = { id: 'dt_01M96AJ50E0RPA5YPNEPKYMAKG', formId: form.id, kind: 'overlay', name: 'Published application', version: 3 }
  const foreign = { ...first, id: 'dt_01M96AJ50E0RPA5YPNEPKYMAKH', formId: 'frm_01M96AJ50E0RPA5YPNEPKYMAKH', name: 'Another application' }
  const restored: PdfOverlayDraft = {
    baseFileId: file.fileId, pages: inspection.pages, font: { family: 'mono', sizePt: 19, color: '#001122' },
    placements: [{ id: 'restored', page: 0, rect: { xPt: 20, yPt: 10, widthPt: 15, heightPt: 20 }, binding: { kind: 'field', key: 'name' } }],
    mappings: new Map([['ApplicantName', { kind: 'field', key: 'name' }]]),
  }
  const loader = vi.mocked(loadPdfOverlayEditor).mockResolvedValue({
    canvas: ({ placements }) => <p>{placements[0]?.id ?? 'Empty canvas'}</p>, inspector: () => null,
    acroForm: ({ bindings }) => <p>{bindings.has('ApplicantName') ? 'Name mapping restored' : 'No mapping'}</p>,
    serialize: () => ({ marker: 'defined' }),
    deserialize: definition => (definition as { marker?: unknown }).marker === 'defined' ? restored : undefined,
  })
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname, searchParams } = new URL(String(input), location.origin)
    if (pathname === formPath) return Response.json(form, { headers: { ETag: '"rev-0"' } })
    if (pathname === sourcesPath) return Response.json({ items: [source, file], nextCursor: null })
    if (pathname === templatesPath) {
      expect(searchParams.get('kind')).toBe('overlay')
      expect(searchParams.get('formId')).toBe(form.id)
      return Response.json({ items: [first, foreign], nextCursor: null })
    }
    if (pathname === templatesPath + '/' + first.id) {
      if (init?.method === 'PATCH') {
        expect(new Headers(init.headers).get('If-Match')).toBe('"version-3"')
        expect(JSON.parse(String(init.body))).toEqual({ name: 'Edited locally', definition: { marker: 'defined' } })
        return Response.json({ ...first, name: 'Edited locally', version: 4, definition: { marker: 'defined' } }, { headers: { ETag: '"version-4"' } })
      }
      return Response.json({ ...first, definition: { marker: 'defined' } }, { headers: { ETag: '"version-3"' } })
    }
    if (pathname === sourcesPath + '/' + file.fileId) return Response.json({ ...file, inspection })
    if (pathname === sourcesPath + '/' + file.fileId + '/pages/0') return new Response(png, { headers: { 'Content-Type': 'image/png' } })
    return new Response(null, { status: 404 })
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <OverlayWorkspace formId={form.id} back="/admin/forms/example/documents" requestedTemplate={first.id} />
    </TenantScope></I18nProvider>))
    const selector = page.getByRole('combobox', { name: 'PDF template' })
    await expect.element(selector).toHaveTextContent(first.name)
    await expect.element(page.getByRole('heading', { name: file.name })).toBeVisible()
    await expect.element(page.getByText('restored', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Name mapping restored')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Publish new version' })).toBeDisabled()
    await page.getByText('Font and color', { exact: true }).click()
    await expect.element(page.getByRole('combobox', { name: 'Font family' })).toHaveTextContent('Monospace')
    await expect.element(page.getByRole('spinbutton', { name: 'Font size (pt)' })).toHaveValue(19)
    expect(new URL(location.href).searchParams.get('overlayTemplate')).toBe(first.id)

    const name = page.getByRole('textbox', { name: 'Template name' })
    await name.fill('Edited locally')
    await selector.click()
    expect(page.getByRole('option', { name: foreign.name }).elements()).toHaveLength(0)
    await page.getByRole('option', { name: 'New template', exact: true }).click()
    await expect.element(page.getByRole('alertdialog')).toBeVisible()
    await page.getByRole('button', { name: 'Keep editing' }).click()
    await expect.element(name).toHaveValue('Edited locally')
    await page.getByRole('button', { name: 'Publish new version' }).click()
    await expect.element(page.getByText('Version published · v4', { exact: true })).toBeVisible()
    await selector.click()
    await page.getByRole('option', { name: 'New template', exact: true }).click()
    await expect.element(page.getByText('Empty canvas')).toBeVisible()
    expect(new URL(location.href).searchParams.has('overlayTemplate')).toBe(false)
  } finally {
    root.unmount()
    host.remove()
    history.replaceState(null, '', priorUrl)
    vi.unstubAllGlobals()
    loader.mockRestore()
  }
})

test('opens the scanned layout as a draft and preserves a placement edited locally', async () => {
  const priorUrl = location.href
  const digitized = { ...uploaded, status: 'clean' }
  const overlayPath = formPath + '/draft/digitized-overlay'
  const schema: FormSchema = {
    schemaVersion: 1,
    settings: { defaultLocale: 'en', locales: ['en'], mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
      antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
    pages: [{ id: 'pg_01M96AJ50E0RPA5YPNEPKYMAKG', children: [] }], nodes: {}, variables: [], plugins: {},
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  }
  const placements = [{
    id: 'digitized-1-1', page: 0, rect: { xPt: 60, yPt: 200, widthPt: 300, heightPt: 100 }, binding: { kind: 'field', key: 'name' },
  }]
  const loader = vi.mocked(loadPdfOverlayEditor).mockResolvedValue({
    canvas: ({ placements, onChange }) => {
      const first = placements[0]
      return first ? <div>
        <p>{first.id} at {first.rect.xPt} pt</p>
        <button type="button" onClick={() => onChange(first.id, { ...first.rect, xPt: 72 })}>Move box right</button>
      </div> : <p>Empty canvas</p>
    },
    inspector: () => null, acroForm: () => null, serialize: () => ({ marker: 'defined' }), deserialize: undefined,
  })
  let opened = 0
  let published = 0
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname } = new URL(String(input), location.origin)
    if (pathname === templatesPath) {
      if (init?.method !== 'GET') published++
      return Response.json({ items: [], nextCursor: null })
    }
    if (pathname === formPath) return Response.json(form, { headers: { ETag: '"rev-0"' } })
    if (pathname === formPath + '/draft') return Response.json({ schema, rev: 0 })
    if (pathname === sourcesPath) return Response.json({ items: [source], nextCursor: null })
    if (pathname === overlayPath) {
      if (init?.method === 'GET') return Response.json({ available: true })
      opened++
      expect(JSON.parse(String(init?.body))).toEqual({ rev: 0 })
      return Response.json({ source: digitized, placements, skipped: 2 })
    }
    if (pathname === sourcesPath + '/' + source.fileId) return Response.json({ ...source, inspection })
    if (pathname === sourcesPath + '/' + digitized.fileId) return Response.json({ ...digitized, inspection })
    if (pathname.startsWith(sourcesPath + '/') && pathname.endsWith('/pages/0')) {
      return new Response(png, { headers: { 'Content-Type': 'image/png' } })
    }
    throw new Error('Unexpected request: ' + pathname)
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  const digitizationProfile = { ...profile, permissions: { tenant: ['ai:use'], workspaces: { workspace: ['forms:create', 'documents:manage'] } } }
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={digitizationProfile}>
      <OverlayWorkspace formId={form.id} back="/admin/forms/example/documents" />
    </TenantScope></I18nProvider>))
    const button = page.getByRole('button', { name: 'Open scanned layout', exact: true })
    await expect.element(button).toBeEnabled()
    await expect.element(page.getByRole('heading', { name: source.name })).toBeVisible()
    await button.click()
    await expect.element(page.getByRole('heading', { name: digitized.name })).toBeVisible()
    await expect.element(page.getByText('digitized-1-1 at 60 pt', { exact: true })).toBeVisible()
    await expect.element(page.getByText('2 fields need manual placement.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Move box right', exact: true }).click()
    await button.click()
    await expect.poll(() => opened).toBe(2)
    await expect.element(button).toBeEnabled()
    await expect.element(page.getByText('digitized-1-1 at 72 pt', { exact: true })).toBeVisible()
    expect(published).toBe(0)
  } finally { root.unmount(); host.remove(); history.replaceState(null, '', priorUrl); vi.unstubAllGlobals(); loader.mockRestore() }
})
