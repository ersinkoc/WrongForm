import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ResponseExports } from './exports.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const exportId = 'exp_0123456789ABCDEFGHJKMNPQRS'
const transformer = { id: 'tsc_0123456789ABCDEFGHJKMNPQRS', name: 'prepare_billing' }
const createdAt = '2026-03-16T12:15:00Z'
const expiresAt = '2030-03-22T12:15:00Z'

test('exports selected responses, follows progress and requests a fresh download', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let requested = false
  let listed = 0
  let body: unknown
  let key: string | null = null
  const downloads: string[] = []
  const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.getAttribute('href') ?? '')
  })
  const link = `/api/v1/exports/${exportId}/download?exp=42&sig=fixture`
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path.endsWith('/url')) return Response.json({ url: link, expiresAt })
    if (init?.method === 'POST') {
      requested = true
      body = JSON.parse(String(init.body))
      key = new Headers(init.headers).get('idempotency-key')
      return Response.json({ id: exportId, status: 'queued' }, { status: 202 })
    }
    if (path.endsWith('/exports')) {
      const formats = ['csv', 'json', 'xlsx', 'zip']
      if (!requested) return Response.json({ items: [], formats, nextCursor: null, transformers: [transformer] })
      const status = listed++ === 0 ? 'running' : 'ready'
      return Response.json({ items: [{ id: exportId, formId, format: 'zip', status, processedCount: 1,
        rowCount: status === 'ready' ? 1 : null, failureCode: null, createdAt, completedAt: status === 'ready' ? createdAt : null,
        expiresAt: status === 'ready' ? expiresAt : null }], formats, nextCursor: null })
    }
    return new Response(null, { status: 404 })
  }))
  try {
    const ids = ['sub_01']
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <ResponseExports formId={formId} ids={ids} columns={['number', 'status']} filter={{ field: 'status', op: 'eq', value: 'new' }} />
    </ApiProvider></I18nProvider>))
    const trigger = page.getByRole('button', { name: 'Export selection' })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Export responses' })
    await expect.element(dialog.getByRole('radio', { name: 'Excel (.xlsx)' })).toBeChecked()
    await dialog.getByRole('radio', { name: 'ZIP archive' }).click()
    await dialog.getByText('Export options', { exact: true }).click()
    await dialog.getByRole('checkbox', { name: 'Include response attachments' }).click()
    await dialog.getByRole('checkbox', { name: 'Use only visible columns' }).click()
    const selection = dialog.getByRole('combobox', { name: 'Row transformer' })
    await expect.element(selection).toHaveTextContent('No transformer')
    await selection.click()
    await page.getByRole('option', { name: transformer.name }).click()
    await dialog.getByRole('button', { name: 'Create export' }).click()
    await expect.element(dialog.getByText('1 response processed', { exact: true })).toBeVisible()
    await expect.element(dialog.getByText('1 row', { exact: true }), { timeout: 5_000 }).toBeVisible()
    const create = dialog.getByRole('button', { name: 'Create export' })
    await expect.element(create).toBeDisabled()
    await selection.click()
    await page.getByRole('option', { name: 'No transformer' }).click()
    await expect.element(create).toBeEnabled()
    await dialog.getByRole('button', { name: 'Download' }).click()
    await expect.poll(() => downloads).toEqual([link])
    expect(body).toEqual({ format: 'zip', ids, columns: ['number', 'status'], includeFiles: true, transformer: transformer.id,
      filter: { field: 'status', op: 'eq', value: 'new' } })
    expect(key).toBeTruthy()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect.element(trigger).toHaveFocus()
  } finally { root.unmount(); host.remove(); anchorClick.mockRestore(); vi.unstubAllGlobals() }
})
