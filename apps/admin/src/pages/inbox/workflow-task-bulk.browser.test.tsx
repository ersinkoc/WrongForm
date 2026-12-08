import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, WorkflowTaskList } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { WorkflowTasks } from './workflow-tasks.js'

const formId = 'frm_' + '1'.repeat(26)
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['submissions:read'], workspaces: {} },
}

test('confirms bulk approval only for selected tasks whose published steps allow it', async () => {
  const task1 = 'wft_' + '1'.repeat(26)
  const task2 = 'wft_' + '2'.repeat(26)
  const task3 = 'wft_' + '3'.repeat(26)
  let items: WorkflowTaskList['items'] = [task1, task2, task3].map((id, index) => ({
    id, runId: 'wfr_' + String(index + 1).repeat(26), submissionId: 'sub_' + String(index + 1).repeat(26),
    formId, name: 'Approval', title: { en: 'Review ' + (index + 1) }, formTitle: 'Requests', responseNumber: index + 1,
    allowedDecisions: ['approved'], requireComment: 'never', createdAt: '2026-03-16T12:15:00Z',
    ...(id !== task3 && { canApproveInBatch: true as const }),
  }))
  const approvals = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/tasks') return Response.json({ items, forms: [{ id: formId, title: 'Requests' }] })
    expect(url.pathname).toBe('/api/v1/tasks/approve-batch')
    expect(init?.method).toBe('POST')
    approvals(JSON.parse(String(init?.body)))
    items = items.filter(task => task.id === task3)
    return new Response(null, { status: 204 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <WorkflowTasks />
    </TenantScope></I18nProvider>))
    await page.getByRole('checkbox', { name: 'Select Review 1', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Select Review 2', exact: true }).click()
    await expect.element(page.getByRole('checkbox', { name: 'Select Review 3', exact: true })).not.toBeInTheDocument()
    const trigger = page.getByRole('button', { name: 'Approve selected (2)', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Approve selected (2)', exact: true })
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    expect(approvals).not.toHaveBeenCalled()
    await trigger.click()
    await dialog.getByRole('button', { name: 'Approve tasks', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Selected tasks approved.')
    await expect.element(page.getByRole('heading', { name: 'Review 3', exact: true })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Review 1', exact: true })).not.toBeInTheDocument()
    expect(approvals).toHaveBeenCalledExactlyOnceWith({ taskIds: [task1, task2] })
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
