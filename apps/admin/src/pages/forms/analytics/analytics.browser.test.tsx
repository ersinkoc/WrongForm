import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, FormAnalyticsFields, FormAnalyticsFunnel } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { FormAnalyticsReport } from './index.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['analytics:read'], workspaces: {} },
}
const date = '2026-03-05'
const totals = { views: 6, starts: 4, submissions: 3 }
const funnel: FormAnalyticsFunnel = {
  from: date, to: date, title: 'Customer feedback', responsesAvailable: true, totals, days: [{ day: date, ...totals }],
  devices: [{ device: 'mobile', ...totals }], locales: [{ locale: 'en', ...totals }],
  versions: [{ version: 2, ...totals }], availableVersions: [2, 1],
}
const fields: FormAnalyticsFields = {
  from: date, to: date,
  pages: [{ id: 'pg_1', label: 'Contact details', entries: 4, exits: 2, durationMs: 6_000, abandons: 1 }],
  fields: [{ id: 'nd_1', label: 'Feedback', focuses: 4, blurs: 2, durationMs: 5_000, errorBlurs: 1, validationErrors: 1, abandons: 1 }],
}

test('loads form analytics, filters the publication and displays field timings', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const urls: URL[] = []
  const distributions = {
    version: 2,
    fields: [{ id: 'nd_1', label: 'Feedback' }, { id: 'nd_2', label: 'Category' }],
    distribution: { fieldId: 'nd_1', multiple: false, choices: [{ label: 'Happy', count: 4 }, { label: 'Unhappy', count: null }] },
  }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input), window.location.origin)
    urls.push(url)
    if (url.pathname.endsWith('/workflows')) return Response.json({ items: [{ id: 'wfl_fixture', name: 'Application review', version: 2 }] })
    if (url.pathname.endsWith('/analytics')) return Response.json({
      name: 'Application review', version: 2, availableVersions: [2, 1], from: '2026-03-01T10:00:00Z', asOf: '2026-04-01T10:00:00Z',
      steps: [{ id: 'st_review', name: 'Check documents', completed: 3, measured: 2, averageMs: 2_500, medianMs: 2_000,
        approved: 2, rejected: 1, deadlines: 4, breaches: 1, waiting: 1, waitingUnderHour: 0, waitingUnderDay: 1, waitingDayOrMore: 0 }],
    })
    if (url.pathname.endsWith('/responses')) {
      const fieldId = url.searchParams.get('field')
      return Response.json(fieldId === 'nd_2' ? {
        ...distributions, distribution: { fieldId, multiple: true, choices: [{ label: 'Support', count: 5 }] },
      } : distributions)
    }
    return Response.json(url.pathname.endsWith('/fields') ? fields : funnel)
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <FormAnalyticsReport formId="frm_fixture" />
  </TenantScope></I18nProvider>))
  try {
    await expect.element(page.getByRole('heading', { name: 'Analytics' })).toBeVisible()
    await expect.element(page.getByText('Customer feedback')).toBeVisible()
    await page.getByRole('combobox', { name: 'Publication' }).click()
    await page.getByRole('option', { name: 'Version 2' }).click()
    await expect.poll(() => urls.filter(url => url.searchParams.get('version') === '2').length).toBe(2)
    await page.getByRole('tab', { name: 'Pages and fields' }).click()
    await expect.element(page.getByRole('table', { name: 'Page' }).getByRole('row', { name: /Contact details/ })).toBeVisible()
    const field = page.getByRole('table', { name: 'Field' }).getByRole('row', { name: /Feedback/ })
    await expect.element(field.getByRole('cell', { name: '2.5 sec' })).toBeVisible()
    await expect.element(field.getByRole('cell', { name: '50%' })).toBeVisible()
    await page.getByRole('tab', { name: 'Response distributions' }).click()
    await expect.element(page.getByRole('combobox', { name: 'Period' })).not.toBeInTheDocument()
    await expect.element(page.getByText('Happy', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Masked', { exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: 'Field', exact: true }).click()
    await page.getByRole('option', { name: 'Category' }).click()
    await expect.element(page.getByText('Support', { exact: true })).toBeVisible()
    expect(urls.filter(url => url.pathname.endsWith('/responses')).at(-1)?.search).toBe('?version=2&field=nd_2')
    await page.getByRole('tab', { name: 'Workflows' }).click()
    const workflow = page.getByRole('table', { name: 'Workflow steps' }).getByRole('row', { name: /Check documents/ })
    await expect.element(workflow.getByRole('cell', { name: '2.5 sec' })).toBeVisible()
    await expect.element(workflow.getByRole('cell', { name: '25%' })).toBeVisible()
    await expect.element(page.getByText('1–24 hours · 1')).toBeVisible()
    await expect.element(page.getByText('Duration statistics use steps with a recorded start time.')).toBeVisible()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
