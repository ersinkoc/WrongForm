import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { WorkflowRuns } from './workflow-runs.js'

const runId = 'wfr_' + '0'.repeat(26)
const workflowId = 'wfl_' + '0'.repeat(26)
const startedAt = '2026-03-16T12:15:00Z'

test('retries the failed step once and refreshes the current workflow run', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let requests = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url), location.origin).pathname
    if (path === `/api/v1/workflow-runs/${runId}/retry`) {
      expect(init?.method).toBe('POST')
      expect(new Headers(init?.headers).get('idempotency-key')).toBeTruthy()
      requests++
      return Response.json({ id: runId }, { status: 202 })
    }
    if (path.endsWith('/workflow-runs')) return Response.json({ available: [], runs: [{
      id: runId, workflowId, name: 'Expense approval', version: 3, startedAt,
      ...(requests ? { status: 'running', completedAt: null, retryable: false } : { status: 'failed', completedAt: startedAt, retryable: true }),
    }] })
    return new Response(null, { status: 404 })
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><WorkflowRuns submissionId="sub_fixture" /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Retry failed step', exact: true }).click()
    await expect.element(page.getByText('The step retry was queued.', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Running', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Retry failed step', exact: true })).not.toBeInTheDocument()
    expect(requests).toBe(1)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
