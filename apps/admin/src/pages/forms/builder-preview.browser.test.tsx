import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { formBuilderPath, formBuilderPreviewPath } from '../../router.js'
import FormBuilderPreview from './builder-preview.js'

vi.mock('./builder-modules.js', async () => {
  const { createRuntimeRegistry } = await import('@wrongform/renderer')
  return { loadBuilderModules: () => createRuntimeRegistry([]) }
})

const formId = 'frm_' + 'A'.repeat(26)
const tenantId = 'tnt_' + 'A'.repeat(26)
const formApi = `/api/v1/forms/${formId}`
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: tenantId, memberships: [], permissions: { tenant: ['forms:read', 'forms:edit'], workspaces: {} },
}
const date = '2026-12-08T12:00:00Z'
const schema = {
  schemaVersion: 1, nodes: {}, variables: [], plugins: {},
  pages: [{ id: 'pg_01', children: [], title: { en: 'Preview contents' } }],
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

test.each(['ordinary', 'scripted', 'changed'] as const)('opens a %s saved draft in the full-page preview', async mode => {
  await page.viewport(390, 844)
  const previous = location.pathname + location.search + location.hash
  history.replaceState(null, '', formBuilderPreviewPath(formId))
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const importMap = document.createElement('script')
  importMap.type = 'importmap'
  if (mode === 'scripted') {
    importMap.textContent = '{}'
    importMap.dataset.wfEditorForm = formId
    importMap.dataset.wfEditorTenant = tenantId
    importMap.dataset.wfAdminWasm = 'authorized'
    document.head.prepend(importMap)
  }
  const instantiate = vi.spyOn(WebAssembly, 'instantiateStreaming')
  const fetchAsset = globalThis.fetch.bind(globalThis)
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    expect(init?.method).toBe('GET')
    expect(new Headers(init?.headers).get('X-WF-Tenant')).toBe(tenantId)
    if (url.pathname === formApi) return Response.json({ id: formId, workspaceId: 'workspace', title: 'Saved draft', slug: 'saved-draft',
      status: 'draft', draftRev: 7, currentVersionId: null, themeId: null, createdBy: 'editor', createdAt: date, updatedAt: date }, { headers: { ETag: '"7"' } })
    if (url.pathname === formApi + '/draft') return Response.json({ rev: 7, schema: mode === 'ordinary' ? schema : {
      ...schema, pages: schema.pages.map(item => ({ ...item, visible: 'tenant.preview_visible(20, 22) == true' })),
    } })
    if (url.pathname === formApi + '/draft/preview-functions') {
      expect(url.searchParams.get('rev')).toBe('7')
      if (mode === 'changed') return Response.json({ code: 'conflict.stale' }, { status: 409 })
      return Response.json({ rev: 7, scripts: mode === 'ordinary' ? [] : [{ name: 'preview_visible',
        source: 'export default function (args) { return args[0] + args[1] === 42 }' }] })
    }
    throw new Error('Unexpected request in the full-page preview')
  })
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input), location.origin)
    return url.pathname.endsWith('.wasm') ? fetchAsset(input, init) : send(input, init)
  })
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <FormBuilderPreview />
  </TenantScope></I18nProvider>))
  try {
    await expect.element(page.getByRole('link', { name: 'Back to editor' })).toHaveAttribute('href', formBuilderPath(formId))
    if (mode === 'changed') {
      await expect.element(page.getByRole('alert')).toHaveTextContent('Reload the preview to load the latest saved draft.')
    } else {
      await expect.element(page.getByRole('heading', { name: 'Preview contents' })).toBeVisible()
      await page.getByRole('button', { name: 'Test submission' }).click()
      await expect.element(page.getByText('Test submission passed.')).toBeVisible()
      await page.getByRole('button', { name: 'Reset preview' }).click()
      await expect.element(page.getByRole('heading', { name: 'Preview contents' })).toBeVisible()
    }
    if (mode === 'scripted') expect(instantiate).toHaveBeenCalled()
    else expect(instantiate).not.toHaveBeenCalled()
    expect(send.mock.calls).toHaveLength(3)
  } finally {
    root.unmount()
    host.remove()
    importMap.remove()
    instantiate.mockRestore()
    vi.unstubAllGlobals()
    history.replaceState(null, '', previous)
  }
})
