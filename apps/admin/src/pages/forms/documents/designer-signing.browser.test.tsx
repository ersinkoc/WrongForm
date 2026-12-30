import { I18nProvider } from '@oxog/i18n-react'
import { Ok } from '@oxog/vld'
import { createWebSocketBuilderTransport } from '@wrongform/builder-react'
import type { AccountProfile, FormSchema } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { formDocumentsPath } from '../../../router.js'
import { loadPdfDesigner } from '../builder-modules.js'
import FormDocuments from './designer.js'

vi.mock(import('@wrongform/builder-react'), { spy: true })
vi.mock(import('../builder-modules.js'), { spy: true })

test('publishes a designer template when only the signature settings changed', async () => {
  const formId = 'frm_01M96AJ50E0RPA5YPNEPKYMAKG'
  const templateId = 'dt_01M96AJ50E0RPA5YPNEPKYMAKG'
  const formPath = '/api/v1/forms/' + formId
  const templatePath = '/api/v1/document-templates'
  const provider = 'signing-pades/pades-local'
  const profile: AccountProfile = {
    user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
    activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['ai:use'], workspaces: { workspace: ['documents:manage'] } },
  }
  const form = {
    id: formId, workspaceId: 'workspace', title: 'Application form', slug: 'application', status: 'draft',
    draftRev: 4, currentVersionId: null, themeId: null, createdBy: 'editor', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }
  const schema: FormSchema = {
    schemaVersion: 1,
    settings: { defaultLocale: 'en', locales: ['en'], mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
      antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false } },
    pages: [], nodes: {}, variables: [], plugins: {},
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  }
  const summary = { id: templateId, formId, kind: 'designed', name: 'Application', version: 1 }
  const original = { ...summary, definition: { marker: 'same layout' } }
  const transport = createWebSocketBuilderTransport({ tenantId: 'tenant', formId })
  const mockedTransport = vi.mocked(createWebSocketBuilderTransport).mockReturnValue({
    ...transport, getDraft: async () => Ok({ schema, rev: 4 }),
  })
  const designer = vi.mocked(loadPdfDesigner).mockResolvedValue({
    editor: { name: 'designed', create: () => ({}), component: () => <p>Layout editor ready</p> }, elements: [],
  })
  const writes: unknown[] = []
  const sign = { provider, reason: 'Design approved' }
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === formPath) return Response.json(form, { headers: { ETag: '"draft-4"' } })
    if (path === formPath + '/draft/pdf-elements') return Response.json({ items: [] })
    if (path === formPath + '/draft/signing-providers') return Response.json({ items: [provider] })
    if (path === formPath + '/draft/print-preview') return Response.json({ type: 'https://wrongform.dev/errors/plugin.unavailable', status: 503,
      title: 'Service Unavailable', detail: 'Service Unavailable', code: 'plugin.unavailable', requestId: 'request' }, { status: 503 })
    if (path === templatePath) return Response.json({ items: [summary], nextCursor: null })
    if (path === templatePath + '/' + templateId) {
      if (init?.method !== 'PATCH') return Response.json(original, { headers: { ETag: '"version-1"' } })
      expect(new Headers(init.headers).get('If-Match')).toBe('"version-1"')
      writes.push(JSON.parse(String(init.body)))
      return Response.json({ ...original, version: 2, sign }, { headers: { ETag: '"version-2"' } })
    }
    return new Response(null, { status: 404 })
  })
  const priorUrl = location.href
  history.replaceState(null, '', formDocumentsPath(formId) + '?template=' + templateId)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><FormDocuments /></TenantScope></I18nProvider>))
    await expect.element(page.getByText('Layout editor ready')).toBeVisible()
    const publish = page.getByRole('button', { name: 'Publish template' })
    await expect.element(publish).toBeDisabled()
    await page.getByRole('button', { name: 'PDF signature · Unsigned PDF' }).click()
    const dialog = page.getByRole('dialog', { name: 'PDF signature' })
    await dialog.getByRole('combobox', { name: 'Signing provider' }).click()
    await page.getByRole('option', { name: 'Organization certificate' }).click()
    await dialog.getByRole('textbox', { name: 'Reason for signing' }).fill(sign.reason)
    await dialog.getByRole('button', { name: 'Apply signature settings' }).click()
    const start = page.getByRole('button', { name: 'New template' })
    const withAi = page.getByRole('menuitem', { name: 'Design with AI' })
    await start.click()
    await expect.element(page.getByRole('menuitem', { name: 'From an existing PDF' })).toBeVisible()
    await withAi.click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Keep editing' }).click()
    await publish.click()
    await expect.element(page.getByText('Version published · v2')).toBeVisible()
    expect(writes).toEqual([{ name: original.name, definition: original.definition, sign }])
    await expect.element(publish).toBeDisabled()
    await expect.element(page.getByText(/The preview needs the PDF renderer/u)).toBeVisible()
    await start.click()
    await withAi.click()
    await expect.element(page.getByRole('dialog', { name: 'Design with AI' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(start).toHaveFocus()
  } finally {
    root.unmount()
    host.remove()
    history.replaceState(null, '', priorUrl)
    vi.unstubAllGlobals()
    mockedTransport.mockRestore()
    designer.mockRestore()
  }
})
