import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, Cond } from '@wrongform/sdk'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { DocumentBatchAction, DocumentBatchNotice } from './document-batch.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const batchId = 'dbt_0123456789ABCDEFGHJKMNPQRS'
const url = `/api/v1/document-batches/${batchId}/content?tenant=tenant`
const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: [], workspaces: {} },
}

function mount(element: React.ReactNode) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>{element}</TenantScope></I18nProvider>))
  return () => { root.unmount(); host.remove() }
}

const selected = { submissionIds: ['sub_01', 'sub_02'] }
const filtered = { filter: { field: 'status', op: 'eq', value: 'new' } satisfies Cond }

test.each([
  { selection: selected, trigger: 'Create documents', choice: 'Separate PDFs (ZIP)', expected: { ...selected, merge: false } },
  { selection: filtered, trigger: 'Documents from filter', choice: 'One PDF', expected: { ...filtered, merge: true } },
])('queues a document batch from $trigger and restores focus', async ({ selection, trigger, choice, expected }) => {
  const requested = vi.fn()
  const payloads: { body: unknown; key: string | null }[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/v1/documents/bulk' && init?.method === 'POST') {
      payloads.push({ body: JSON.parse(String(init.body)), key: new Headers(init.headers).get('idempotency-key') })
      return payloads.length === 1 ? Response.json({ code: 'validation.document_bulk' }, { status: 422 })
        : Response.json({ id: batchId, status: 'queued', total: 2 }, { status: 202 })
    }
    return new Response(null, { status: 404 })
  }))
  const dispose = mount(<DocumentBatchAction formId={formId} selection={selection} onRequested={requested} />)
  try {
    const button = page.getByRole('button', { name: trigger })
    await button.click()
    const dialog = page.getByRole('dialog', { name: 'Document batch' })
    await expect.element(dialog.getByRole('radio', { name: 'One PDF' })).toBeChecked()
    await dialog.getByRole('radio', { name: choice }).click()
    await dialog.getByRole('button', { name: 'Create batch' }).click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Choose between 1 and 1,000 responses.')
    await dialog.getByRole('button', { name: 'Create batch' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(button).toHaveFocus()
    expect(requested).toHaveBeenCalledExactlyOnceWith(batchId)
    expect(payloads).toEqual([
      { body: { formId, ...expected }, key: expect.any(String) },
      { body: { formId, ...expected }, key: payloads[0]?.key },
    ])
  } finally { dispose(); vi.unstubAllGlobals() }
})

test('restores a batch, follows its progress and streams the ready document in its organization', async () => {
  const dismiss = vi.fn()
  let finished = false
  let preflights = 0
  const downloads: string[] = []
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.getAttribute('href') ?? '')
  })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, config) => {
    if (input === url) {
      expect(config).toMatchObject({ method: 'HEAD', headers: { 'X-WF-Tenant': 'tenant' } })
      preflights++
      return new Response(null, { status: preflights === 1 ? 404 : 200 })
    }
    return Response.json({ id: batchId, formId, status: finished ? 'ready' : 'queued', total: 2, completed: finished ? 2 : 1 })
  }))
  const dispose = mount(<DocumentBatchNotice id={batchId} formId={formId} onDismiss={dismiss} />)
  try {
    await expect.element(page.getByRole('progressbar', { name: 'Document batch' })).toHaveAttribute('value', '1')
    const download = page.getByRole('button', { name: 'Download documents' })
    await expect.element(download).not.toBeInTheDocument()
    finished = true
    await expect.element(download).toBeVisible()
    expect(preflights).toBe(0)
    await download.click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(downloads).toEqual([])
    await download.click()
    await expect.poll(() => downloads).toEqual([url])
    expect(preflights).toBe(2)
    await page.getByRole('button', { name: 'Dismiss document batch' }).click()
    expect(dismiss).toHaveBeenCalledOnce()
  } finally { dispose(); click.mockRestore(); vi.unstubAllGlobals() }
})
