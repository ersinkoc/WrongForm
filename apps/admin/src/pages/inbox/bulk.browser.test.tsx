import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { BulkActions } from './bulk.js'

test('finds and assigns a team member to the selected responses after a failed attempt', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const onApplied = vi.fn()
  const restoreFocus = vi.fn()
  const assignee = { id: 'usr_0123456789ABCDEFGHJKMNPQRS', name: 'Ada Review' }
  const ids = ['sub_first', 'sub_second']
  const calls: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname.endsWith('/assignees')) {
      return Response.json({ items: url.searchParams.get('q') === 'Ada' ? [assignee] : [], nextCursor: null })
    }
    if (url.pathname.endsWith('/bulk') && init?.method === 'POST') {
      calls.push(JSON.parse(String(init.body)))
      return calls.length === 1 ? Response.json({ code: 'validation.submission_bulk' }, { status: 422 })
        : Response.json({ matched: 2, updated: 2 })
    }
    return new Response(null, { status: 404 })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <BulkActions ids={ids} form={{ id: 'form_fixture', workspaceId: 'ws_fixture', title: 'Requests', statuses: [] }}
        onApplied={onApplied} onRestoreFocus={restoreFocus} />
    </ApiProvider></I18nProvider>))
    await page.getByRole('button', { name: 'Bulk actions' }).click()
    const editor = page.getByRole('dialog', { name: 'Bulk actions' })
    const submit = editor.getByRole('button', { name: 'Apply changes' })
    await expect.element(submit).toBeDisabled()
    await editor.getByRole('combobox', { name: 'Action', exact: true }).click()
    await page.getByRole('option', { name: 'Assign to a team member' }).click()
    await editor.getByRole('searchbox', { name: 'Find a team member' }).fill('Ada')
    await expect.poll(() => vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes('?q=Ada'))).toBe(true)
    await editor.getByRole('combobox', { name: 'Assignee' }).click()
    await page.getByRole('option', { name: assignee.name }).click()
    await submit.click()
    await expect.element(editor.getByRole('alert'))
      .toHaveTextContent('The selected change couldn’t be applied. Check the status, assignee, or tag limit.')
    await submit.click()
    await expect.element(editor).not.toBeInTheDocument()
    await expect.poll(() => onApplied.mock.calls).toEqual([[{ matched: 2, updated: 2 }]])
    expect(restoreFocus).toHaveBeenCalledOnce()
    expect(calls).toEqual(Array.from({ length: 2 }, () => ({
      formId: 'form_fixture', ids, action: 'assign', params: { assigneeId: assignee.id },
    })))
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
