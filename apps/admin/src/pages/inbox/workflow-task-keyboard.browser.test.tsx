import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, WorkflowTaskList } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { WorkflowTasks } from './workflow-tasks.js'

const formId = 'frm_' + '1'.repeat(26)
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['submissions:read'], workspaces: {} },
}

test('decides 20 tasks with the keyboard while retaining focus after a failed save', async () => {
  let items: WorkflowTaskList['items'] = Array.from({ length: 20 }, (_, index) => {
    const suffix = String(index + 1).padStart(26, '0')
    return {
      id: 'wft_' + suffix, runId: 'wfr_' + suffix, submissionId: 'sub_' + suffix, formId, name: 'Approval',
      title: { en: 'Review ' + (index + 1) }, formTitle: 'Requests', responseNumber: index + 1,
      allowedDecisions: ['approved'], requireComment: 'never', createdAt: '2026-03-16T12:15:00Z',
    }
  })
  const completed: string[] = []
  let rejectFirst = true
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/tasks') return Response.json({ items, forms: [{ id: formId, title: 'Requests' }] })
    const task = items[0] ?? expect.unreachable('Expected an open task')
    expect(url.pathname).toBe('/api/v1/tasks/' + task.id + '/complete')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ decision: 'approved' })
    if (rejectFirst) {
      rejectFirst = false
      return Response.json({ code: 'conflict.stale', message: 'Please retry' }, { status: 409 })
    }
    completed.push(task.id)
    items = items.slice(1)
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const shortcut = '{Control>}{Enter}{/Control}'
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <WorkflowTasks />
    </TenantScope></I18nProvider>))
    const decision = page.getByRole('combobox', { name: 'Decision', exact: true }).first()
    await expect.element(decision).toBeVisible()
    const first = decision.element()
    if (first instanceof HTMLElement) first.focus()
    for (let index = 0; index < 20; index += 1) {
      await expect.element(decision).toHaveFocus()
      await userEvent.keyboard('{ArrowDown}')
      await expect.element(page.getByRole('option', { name: 'Approve', exact: true })).toBeVisible()
      await userEvent.keyboard('{Enter}')
      await expect.element(decision).toHaveTextContent('Approve')
      await expect.element(decision).toHaveFocus()
      await userEvent.keyboard('{Tab}')
      const comment = page.getByRole('textbox', { name: 'Comment', exact: true }).first()
      await expect.element(comment).toHaveFocus()
      await userEvent.keyboard(shortcut)
      if (index === 0) {
        await expect.element(page.getByRole('alert')).toBeVisible()
        await expect.element(comment).toHaveFocus()
        await expect.element(decision).toHaveTextContent('Approve')
        await userEvent.keyboard(shortcut)
      }
      await expect.poll(() => completed.length).toBe(index + 1)
    }
    await expect.element(page.getByRole('button', { name: 'Open', exact: true })).toHaveFocus()
    await expect.element(decision).not.toBeInTheDocument()
    expect(new Set(completed).size).toBe(20)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}, 30_000)
