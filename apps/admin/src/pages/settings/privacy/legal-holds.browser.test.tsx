import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, LegalHold } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { LegalHolds } from './legal-holds.js'

test('places a hold from form search, reads its reason on demand and confirms release with the latest revision', async () => {
  const base = '/api/v1/tenant/legal-holds'
  const formId = 'frm_' + '1'.repeat(26)
  const holdId = 'lhd_' + '1'.repeat(26)
  const actor = 'usr_' + '1'.repeat(26)
  const time = '2026-03-16T12:15:00Z'
  const reason = 'Preserve the vendor intake during review.'
  const tag = '"hold-revision"'
  let hold: LegalHold | undefined
  let detailReads = 0
  let releases = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, config) => {
    const { pathname, searchParams } = new URL(String(input), location.origin)
    const headers = new Headers(config?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (pathname === '/api/v1/forms') {
      expect(searchParams.get('q')).toBe('Vendor')
      return Response.json({ items: [{ id: formId, title: 'Vendor intake', slug: 'vendor-intake', status: 'published',
        workspaceId: 'workspace', draftRev: 4, currentVersionId: 'fv', themeId: null, createdBy: actor, createdAt: time, updatedAt: time }], nextCursor: null })
    }
    if (pathname === base && config?.method === 'POST') {
      expect(headers.get('Idempotency-Key')).toBeTruthy()
      expect(JSON.parse(String(config.body))).toEqual({ subjectType: 'form', subjectId: formId, reason })
      hold = { id: holdId, subjectType: 'form', subjectId: formId, createdBy: actor, createdAt: time, releasedAt: null, releasedBy: null }
      return Response.json(hold, { status: 201, headers: { ETag: tag } })
    }
    if (pathname === base) {
      const status = searchParams.get('status')
      return Response.json({ items: hold && (status === 'active') === (hold.releasedAt === null) ? [hold] : [], nextCursor: null })
    }
    if (!hold) throw new Error('Expected a saved legal hold')
    if (pathname === base + '/' + holdId) {
      detailReads += 1
      return Response.json({ ...hold, reason }, { headers: { ETag: tag } })
    }
    expect(pathname).toBe(base + '/' + holdId + '/release')
    expect(headers.get('If-Match')).toBe(tag)
    releases += 1
    hold = { ...hold, releasedBy: actor, releasedAt: time }
    return Response.json(hold, { headers: { ETag: '"released"' } })
  }))
  const profile: AccountProfile = {
    user: { id: actor, email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
    activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['gdpr:manage', 'forms:read'], workspaces: {} },
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><LegalHolds /></TenantScope></I18nProvider>))
  try {
    await expect.element(page.getByText('There are no active legal holds.')).toBeVisible()
    await page.getByRole('button', { name: 'New legal hold' }).click()
    const create = page.getByRole('dialog', { name: 'New legal hold' })
    await create.getByRole('textbox', { name: 'Find a form by name' }).fill('Vendor')
    await create.getByRole('button', { name: 'Search', exact: true }).click()
    await create.getByRole('button', { name: 'Vendor intake' }).click()
    await expect.element(create.getByRole('textbox', { name: 'Record ID' })).toHaveValue(formId)
    await create.getByRole('textbox', { name: 'Reason' }).fill(reason)
    await create.getByRole('button', { name: 'Start hold' }).click()
    await expect.element(page.getByText('Legal hold is active.')).toBeVisible()
    const view = page.getByRole('button', { name: 'View hold' })
    await expect.element(view).toBeVisible()
    expect(detailReads).toBe(0)
    await view.click()
    const detail = page.getByRole('dialog', { name: 'Legal hold details' })
    await expect.element(detail.getByText(reason)).toBeVisible()
    await detail.getByRole('button', { name: 'Release hold', exact: true }).click()
    expect(releases).toBe(0)
    await detail.getByRole('button', { name: 'Confirm release' }).click()
    await expect.element(page.getByText('Legal hold released.')).toBeVisible()
    await expect.element(page.getByText('There are no active legal holds.')).toBeVisible()
    await page.getByRole('button', { name: 'Released', exact: true }).click()
    await expect.element(view).toBeVisible()
    expect(detailReads).toBe(1)
    expect(releases).toBe(1)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
