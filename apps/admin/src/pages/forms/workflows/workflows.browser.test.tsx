import type { WorkflowInspectorProps } from '@wrongform/plugin-sdk/client'
import { I18nProvider } from '@oxog/i18n-react'
import type { FormMetadata } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { formWorkflowsPath } from '../../../router.js'
import FormWorkflows from './index.js'

vi.mock('../builder-modules.js', () => ({
  loadWorkflowInspector: async () => ({ config, onChange }: WorkflowInspectorProps) => <label>
    New response status
    <input value={String(config.status)} onChange={event => onChange({ ...config, status: event.currentTarget.value })} />
  </label>,
}))

const date = '2026-03-20T15:15:00Z'
const form: FormMetadata = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'fixture', title: 'Expense requests',
  status: 'published', draftRev: 4, currentVersionId: 'fv_fixture', themeId: null, createdBy: 'usr_fixture', createdAt: date, updatedAt: date }
const workflowId = 'wfl_' + '0'.repeat(26)
const firstTag = '"' + 'a'.repeat(64) + '"'
const nextTag = '"' + 'b'.repeat(64) + '"'

test('creates, edits and archives a workflow from the form page', async () => {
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
  let archives = 0
  const headers = { ETag: firstTag }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/v1/forms/' + form.id) return Response.json(form, { headers })
    if (path.endsWith('/workflow-steps')) return Response.json({ fields: [], steps: [
      { type: 'workflow-core-steps/set-status', label: { en: 'Set status' }, icon: 'flag',
        category: 'automatic', defaultConfig: { status: 'new' } },
    ] })
    if (path.endsWith('/' + workflowId) && init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe(firstTag)
      const input = JSON.parse(String(init.body))
      saved = input
      return Response.json({ ...close, ...input }, { headers: { ETag: nextTag } })
    }
    if (path.endsWith('/' + workflowId) && init?.method === 'DELETE') {
      expect(new Headers(init.headers).get('if-match')).toBe(nextTag)
      ++archives
      return Response.json({ ...close, ...(saved as { name: string }), status: 'archived' }, { headers })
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
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    const palette = page.getByRole('dialog', { name: 'Add step', exact: true })
    await palette.getByRole('combobox', { name: 'Step type' }).click()
    await page.getByRole('option', { name: 'Set status', exact: true }).click()
    await palette.getByRole('button', { name: 'Add step', exact: true }).click()
    await expect.element(page.getByText('Set status', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Start', { exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: 'Step name' }).fill('Mark reviewed')
    await page.getByRole('textbox', { name: 'New response status' }).fill('reviewed')
    await page.getByRole('switch', { name: 'Show this step to the respondent' }).click()
    const graph = page.getByRole('region', { name: 'Workflow graph' })
    const startNode = graph.getByRole('button', { name: /Mark reviewed/u })
    await startNode.click()
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}')
    await page.getByRole('button', { name: 'Add connection', exact: true }).click()
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('done')
    await page.getByRole('textbox', { name: 'Condition (optional)', exact: true }).fill('true')
    await expect.element(graph.getByText('Finish', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Draft saved')
    expect(saved).toMatchObject({ name: 'Expense requests', draft: {
      start: expect.stringMatching(/^st_/u), settings: { tracking: { enabled: true } },
      steps: { [String((saved as { draft: { start: string } }).draft.start)]: {
        type: 'workflow-core-steps/set-status', name: { en: 'Mark reviewed' }, public: true, config: { status: 'reviewed' }, transitions: [{ on: 'done', to: '$end', when: 'true' }],
        position: { x: expect.any(Number), y: expect.any(Number) },
      } },
    } })
    const archiveButton = page.getByRole('button', { name: 'Archive workflow', exact: true })
    await archiveButton.click()
    const confirmArchive = page.getByRole('alertdialog', { name: 'Archive workflow', exact: true })
    await confirmArchive.getByRole('button', { name: 'Cancel' }).click()
    expect(archives).toBe(0)
    await archiveButton.click()
    await confirmArchive.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect.element(page.getByRole('link', { name: 'Expense requests, Archived' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Workflow name' })).toBeDisabled()
    await expect.element(archiveButton).not.toBeInTheDocument()
    expect(archives).toBe(1)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    history.replaceState(null, '', prior)
  }
})

test.each(['Save changes', 'Publish workflow'] as const)('keeps graph edits made while %s is in flight', async action => {
  const prior = location.href
  history.replaceState(null, '', formWorkflowsPath(form.id) + '?' + new URLSearchParams({ workflow: workflowId }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const step = { id: 'st_start', type: 'workflow-core-steps/set-status', name: { en: 'Mark reviewed' },
    config: { status: 'new' }, transitions: [{ on: 'done', to: '$end' }] }
  const draft = { version: 1, start: step.id, steps: { [step.id]: step }, trigger: { kind: 'manual' },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
  const summary = { id: workflowId, name: 'Expense approval', status: 'draft', currentVersion: null }
  const firstPublishes = action === 'Publish workflow'
  const writeRequests: { method: string | undefined; etag: string | null; body: Record<string, unknown> }[] = []
  let release = () => {}
  const pending = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/v1/forms/' + form.id) return Response.json(form, { headers: { ETag: firstTag } })
    if (path.endsWith('/workflow-steps')) return Response.json({ fields: [], steps: [
      { type: step.type, label: { en: 'Set status' }, icon: 'flag', category: 'automatic', defaultConfig: { status: 'new' } },
    ] })
    if (path.endsWith('/workflows')) return Response.json({ items: [summary], nextCursor: null })
    if (path.endsWith('/' + workflowId) && init?.method === 'GET') return Response.json({ ...summary, draft }, { headers: { ETag: firstTag } })
    if (path.endsWith('/' + workflowId + '/publish') || (path.endsWith('/' + workflowId) && init?.method === 'PUT')) {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      writeRequests.push({ method: init?.method, etag: new Headers(init?.headers).get('if-match'), body })
      if (writeRequests.length === 1) await pending
      return Response.json({ ...summary, draft, ...body, ...(firstPublishes && { status: 'published', currentVersion: 1 }) },
        { headers: { ETag: nextTag } })
    }
    return new Response(null, { status: 404 })
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><FormWorkflows /></ApiProvider></I18nProvider>))
  try {
    const graph = page.getByRole('region', { name: 'Workflow graph' })
    await graph.getByRole('button', { name: /Mark reviewed/u }).click()
    const name = page.getByRole('textbox', { name: 'Step name' })
    if (!firstPublishes) await name.fill('First edit')
    const save = page.getByRole('button', { name: 'Save changes', exact: true })
    const publish = page.getByRole('button', { name: 'Publish workflow', exact: true })
    await page.getByRole('button', { name: action, exact: true }).click()
    await expect.poll(() => writeRequests.length).toBe(1)
    await name.fill('Newer edit')
    const result = page.getByRole('textbox', { name: 'Result', exact: true })
    await result.fill('complete')
    await expect.element(save).toBeDisabled()
    release()
    const notice = firstPublishes ? 'Version 1 published' : 'Draft saved'
    const status = page.getByRole('status').filter({ hasText: notice })
    await expect.element(status).toBeVisible()
    expect((name.element() as HTMLInputElement).value).toBe('Newer edit')
    expect((result.element() as HTMLInputElement).value).toBe('complete')
    await expect.element(status).toHaveTextContent(notice + '. Unsaved changes remain.')
    await expect.element(publish).toBeDisabled()
    await save.click()
    await expect.element(page.getByRole('status').filter({ hasText: 'Draft saved' })).toHaveTextContent('Draft saved')
    expect(writeRequests).toHaveLength(2)
    expect(writeRequests[0]).toMatchObject({ method: firstPublishes ? 'POST' : 'PUT', etag: firstTag })
    expect(writeRequests[1]).toMatchObject({ method: 'PUT', etag: nextTag,
      body: { draft: { steps: { [step.id]: { name: { en: 'Newer edit' }, transitions: [{ on: 'complete' }] } } } } })
  } finally {
    release()
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    history.replaceState(null, '', prior)
  }
})

test('opens the first active workflow when the address names none', async () => {
  const prior = location.href
  history.replaceState(null, '', formWorkflowsPath(form.id))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const draft = { version: 1, start: 'st_start', steps: {}, trigger: { kind: 'manual' },
    settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } } }
  const items = [
    { id: 'wfl_' + '1'.repeat(26), name: 'Old approval', status: 'archived', currentVersion: 1 },
    { id: workflowId, name: 'Expense approval', status: 'draft', currentVersion: null },
  ]
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async url => {
    const path = new URL(String(url), location.origin).pathname
    if (path === '/api/v1/forms/' + form.id) return Response.json(form, { headers: { ETag: firstTag } })
    if (path.endsWith('/workflow-steps')) return Response.json({ fields: [], steps: [] })
    if (path.endsWith('/workflows')) return Response.json({ items, nextCursor: null })
    const item = items.find(({ id }) => path.endsWith('/' + id))
    return item ? Response.json({ ...item, draft }, { headers: { ETag: firstTag } }) : new Response(null, { status: 404 })
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><FormWorkflows /></ApiProvider></I18nProvider>))
  try {
    await expect.element(page.getByRole('textbox', { name: 'Workflow name' })).toHaveValue('Expense approval')
    await expect.element(page.getByRole('link', { name: 'Expense approval, Draft' })).toHaveAttribute('aria-current', 'page')
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    history.replaceState(null, '', prior)
  }
})
