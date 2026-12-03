import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ExportNotices } from './export-notices.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const id = 'exp_0123456789ABCDEFGHJKMNPQRS'
const at = '2026-03-16T12:15:00Z'

test('notifies from the inbox when an export completes and links to the same job', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const dismiss = vi.fn()
  let calls = 0
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => {
    const ready = calls++ > 0
    return Response.json({ id, formId, format: 'xlsx', status: ready ? 'ready' : 'queued', processedCount: ready ? 1 : 0,
      rowCount: ready ? 1 : null, failureCode: null, createdAt: at, completedAt: ready ? at : null, expiresAt: ready ? '2030-03-22T12:15:00Z' : null })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <ExportNotices formId={formId} exportIds={[id]} onDismiss={dismiss} />
    </ApiProvider></I18nProvider>))
    const link = page.getByRole('link', { name: 'View export' })
    await expect.element(link).toHaveAttribute('href', `/admin/forms/${formId}/submissions?export=${id}`)
    expect(calls).toBe(2)
    await page.getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => dismiss.mock.calls).toEqual([[id]])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
