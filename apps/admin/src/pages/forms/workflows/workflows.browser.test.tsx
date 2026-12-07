import { I18nProvider } from '@oxog/i18n-react'
import type { FormMetadata } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { formWorkflowsPath } from '../../../router.js'
import FormWorkflows from './index.js'

const date = '2026-03-20T15:15:00Z'
const form: FormMetadata = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'fixture', title: 'Expense requests',
  status: 'published', draftRev: 4, currentVersionId: 'fv_fixture', themeId: null, createdBy: 'usr_fixture', createdAt: date, updatedAt: date }
const workflowId = 'wfl_' + '0'.repeat(26)
const firstTag = '"' + 'a'.repeat(64) + '"'
const nextTag = '"' + 'b'.repeat(64) + '"'

test('creates a workflow from the form page and saves its name and tracking settings', async () => {
  const prior = location.href
  history.replaceState(null, '', formWorkflowsPath(form.id))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)

  const summary = { id: workflowId, name: 'Expense approval', status: 'draft', currentVersion: null }
  const draft = { version: 1, start: 'st_start', steps: {}, trigger: { kind: 'manual' },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
  const close = { ...summary, draft }
  let created = false
  let saved: unknown
  const headers = { ETag: firstTag }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/v1/forms/' + form.id) return Response.json(form, { headers })
    if (path.endsWith('/' + workflowId) && init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe(firstTag)
      const input = JSON.parse(String(init.body))
      saved = input
      return Response.json({ ...close, ...input }, { headers: { ETag: nextTag } })
    }
    if (path.endsWith('/' + workflowId)) return Response.json(close, { headers })
    if (path.endsWith('/workflows') && init?.method === 'POST') {
      expect(new Headers(init.headers).get('idempotency-key')).toBeTruthy()
      expect(JSON.parse(String(init.body))).toEqual({ name: summary.name })
      created = true
      return Response.json(close, { status: 201, headers })
    }
    if (path.endsWith('/workflows')) return Response.json({ items: created ? [summary] : [], nextCursor: null })
    return new Response(null, { status: 404 })
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><FormWorkflows /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'New workflow', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Expense approval')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect.element(page.getByRole('link', { name: 'Expense approval, Draft' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Expense requests')
    await page.getByRole('switch', { name: 'Show progress to the respondent' }).click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Draft saved')
    expect(saved).toMatchObject({ name: 'Expense requests', draft: { settings: { tracking: { enabled: true } } } })
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    history.replaceState(null, '', prior)
  }
})
