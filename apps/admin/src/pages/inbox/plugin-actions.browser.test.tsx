import { I18nProvider } from '@oxog/i18n-react'
import type { InboxActionDescriptor } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { PluginActions } from './plugin-actions.js'

const action: InboxActionDescriptor = {
  pluginId: 'review-tool', name: 'queue', label: { en: 'Queue review' }, icon: 'check', scope: 'bulk',
  paramsSchema: {
    type: 'object', additionalProperties: false, required: ['note', 'size', 'notify'],
    properties: {
      note: { type: 'string', title: 'Review note', minLength: 1 },
      size: { type: 'integer', title: 'Batch size', minimum: 1 },
      notify: { type: 'boolean', title: 'Notify reviewers', default: false },
      category: { type: 'string', title: 'Category', enum: ['general', 'priority'] },
    },
  },
}

test('executes a typed plugin action for exactly the selected responses and restores focus', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const applied = vi.fn<(message: string) => void>()
  const ids = ['sub_first', 'sub_second']
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ message: { en: 'Review queued' } }))
  vi.stubGlobal('fetch', fetch)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <PluginActions actions={[action]} mode="bulk" formId="fixture" ids={ids} onApplied={applied} />
    </ApiProvider></I18nProvider>))
    const menu = page.getByRole('button', { name: 'Plugin actions' })
    await menu.click()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    const dialog = page.getByRole('dialog', { name: 'Queue review' })
    await expect.element(dialog.getByText('This action will run on 2 selected responses.')).toBeVisible()
    const submit = dialog.getByRole('button', { name: 'Run action' })
    await submit.click()
    expect(fetch).not.toHaveBeenCalled()
    await dialog.getByRole('textbox', { name: 'Review note' }).fill('Check the assignment')
    await dialog.getByRole('spinbutton', { name: 'Batch size' }).fill('3')
    await dialog.getByRole('combobox', { name: 'Category' }).click()
    await page.getByRole('option', { name: 'priority', exact: true }).click()
    await submit.click()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(menu).toHaveFocus()
    expect(applied).toHaveBeenCalledExactlyOnceWith('Review queued')
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/forms/fixture/inbox-actions/review-tool/queue', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ ids, mode: 'bulk', params: { note: 'Check the assignment', size: 3, notify: false, category: 'priority' } }),
    }))
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
