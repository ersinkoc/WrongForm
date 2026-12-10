import { I18nProvider } from '@oxog/i18n-react'
import { previewScenarioScope } from '@wrongform/builder-react'
import type { FormSchema } from '@wrongform/plugin-sdk/client'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { OverlayDraftProof } from './overlay-draft-proof.js'

const formId = 'frm_01M96AJ50E0RPA5YPNEPKYMAKG'
const workspaceId = 'workspace'
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: [], workspaces: { [workspaceId]: ['documents:manage'] } },
}
const schema: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en', 'tr'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_01M96AJ50E0RPA5YPNEPKYMAKG', children: ['nd_topic', 'nd_private'] }],
  nodes: {
    nd_topic: { id: 'nd_topic', kind: 'field', key: 'topic', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } },
    nd_private: { id: 'nd_private', kind: 'field', key: 'private_note', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, sensitive: true },
  }, variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC'

test('renders unsaved overlay pages for the current form draft and scoped examples', async () => {
  const scope = previewScenarioScope('tenant', 'editor', formId)
  const other = previewScenarioScope('tenant', 'someone-else', formId)
  const name = 'Team request demo'
  const original = JSON.stringify({ name, values: { topic: 'Example', private_note: 'Private fixture', removed_key: 'Removed' } })
  localStorage.setItem(scope + encodeURIComponent(name), original)
  localStorage.setItem(other + encodeURIComponent('Private example'), JSON.stringify({ name: 'Private example', values: { topic: 'Hidden' } }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const definition = { baseFileId: 'fil_01M96AJ50E0RPA5YPNEPKYMAKG', changes: [{ page: 0, text: 'Unsaved box' }] }
  const reload = vi.fn()
  let stale = false
  const render = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(new URL(String(url), location.origin).pathname).toBe(`/api/v1/forms/${formId}/draft/print-preview`)
    expect(init?.method).toBe('POST')
    if (stale) return Response.json({ code: 'conflict.stale' }, { status: 409 })
    return Response.json({ rev: 9, pages: [1, 2].map(page => ({ page, widthPt: 595, heightPt: 842, png })) })
  })
  vi.stubGlobal('fetch', render)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <OverlayDraftProof formId={formId} locale="en" definition={definition}
        draft={{ schema, rev: 9, workspaceId, reload }} />
    </TenantScope></I18nProvider>))
    expect(render).not.toHaveBeenCalled()
    const trigger = page.getByRole('button', { name: 'Print preview', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Layout print preview' })
    await expect.element(dialog.getByRole('img', { name: 'Page 1', exact: true })).toHaveAttribute('data-preview-width', '3')
    await dialog.getByRole('button', { name: 'Next page' }).click()
    await expect.element(dialog.getByRole('img', { name: 'Page 2', exact: true })).toBeVisible()
    expect(dialog.getByRole('button', { name: 'Choose a saved response' }).elements()).toHaveLength(0)
    await dialog.getByRole('combobox', { name: 'Sample response' }).click()
    expect(page.getByRole('option', { name: 'Private example' }).elements()).toHaveLength(0)
    await page.getByRole('option', { name }).click()
    await expect.element(dialog.getByRole('img', { name: 'Page 1', exact: true })).toBeVisible()
    expect(render.mock.calls.map(([, request]) => JSON.parse(String(request?.body)))).toEqual([
      { rev: 9, layout: 'overlay', locale: 'en', definition },
      { rev: 9, layout: 'overlay', locale: 'en', definition, sampleValues: { topic: 'Example' } },
    ])
    expect(localStorage.getItem(scope + encodeURIComponent(name))).toBe(original)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.element(trigger).toHaveFocus()
    stale = true
    await trigger.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('The form draft changed while this editor was open.')
    await dialog.getByRole('button', { name: 'Reload the form draft' }).click()
    expect(reload).toHaveBeenCalledOnce()
  } finally {
    root.unmount()
    host.remove()
    localStorage.removeItem(scope + encodeURIComponent(name))
    localStorage.removeItem(other + encodeURIComponent('Private example'))
    vi.unstubAllGlobals()
  }
})
