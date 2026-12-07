import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { AskPanel } from './ask-panel.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const example = 'How many responses are in each status?'
const result = {
  title: 'Responses by status', answer: 'Twelve responses are new.', chart: 'bar',
  columns: [{ key: 'status', label: 'Status', role: 'dimension' }, { key: 'total', label: 'Total', role: 'metric' }],
  rows: [{ status: 'New', total: 12 }, { status: 'In review', total: 5 }], suppressed: true,
}
function mount() {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <AskPanel formId={formId} />
  </ApiProvider></I18nProvider>))
  return () => { root.unmount(); host.remove() }
}

test('asks from the inbox, switches from the chart to its accessible table, and restores focus', async () => {
  await page.viewport(390, 844)
  const fetcher = vi.fn<typeof globalThis.fetch>(async () => Response.json(result))
  vi.stubGlobal('fetch', fetcher)
  const dispose = mount()
  try {
    const trigger = page.getByRole('button', { name: 'Ask about responses' })
    trigger.element().focus()
    await userEvent.keyboard('{Enter}')
    const dialog = page.getByRole('dialog', { name: 'Ask about responses' })
    await dialog.getByRole('button', { name: example }).click()
    await expect.element(dialog.getByRole('textbox', { name: 'Question' })).toHaveValue(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.element(dialog.getByText('Twelve responses are new.')).toBeVisible()
    await expect.element(dialog.getByText('Small groups were omitted.')).toBeVisible()
    await expect.element(dialog.getByRole('img', { name: 'Responses by status' })).toBeVisible()
    await dialog.getByRole('tab', { name: 'Table' }).click()
    await expect.element(dialog.getByRole('table', { name: 'Responses by status' })).toBeVisible()
    await expect.element(dialog.getByRole('cell', { name: '12' })).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    expect(dialog.element().getBoundingClientRect().right).toBeLessThanOrEqual(390)
    expect(fetcher.mock.calls).toHaveLength(1)
    const [url, options] = fetcher.mock.calls[0] ?? []
    expect(new URL(String(url), location.origin).pathname).toBe(`/api/v1/forms/${formId}/ai/ask`)
    expect(JSON.parse(String(options?.body))).toEqual({ question: example })
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
  } finally { dispose(); vi.unstubAllGlobals() }
})

test('aborts a question when the panel closes and falls back to a table for an unavailable chart', async () => {
  let signal: AbortSignal | undefined
  let calls = 0
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_, init) => {
    if (++calls === 1) {
      signal = init?.signal ?? undefined
      return new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal?.reason), { once: true }))
    }
    return Response.json({ ...result, chart: 'pie', rows: [{ status: 'New', total: null }] })
  }))
  const dispose = mount()
  try {
    const open = page.getByRole('button', { name: 'Ask about responses' })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Ask about responses' })
    await dialog.getByRole('textbox', { name: 'Question' }).fill(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.poll(() => signal?.aborted).toBe(false)
    await userEvent.keyboard('{Escape}')
    expect(signal?.aborted).toBe(true)
    await open.click()
    await dialog.getByRole('textbox', { name: 'Question' }).fill(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.element(dialog.getByRole('table', { name: 'Responses by status' })).toBeVisible()
    await expect.element(dialog.getByRole('img')).not.toBeInTheDocument()
  } finally { dispose(); vi.unstubAllGlobals() }
})
