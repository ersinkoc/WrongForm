import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, FormLink, FormMetadata } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { FormShareDialog } from './share-dialog.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['forms:edit', 'links:manage'], workspaces: {} },
}
const date = '2026-12-03T08:30:00Z'
const form: FormMetadata = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'fixture', title: 'R&D "trial" <check>',
  status: 'published', draftRev: 4, currentVersionId: 'fv_fixture', themeId: null,
  createdBy: 'usr_fixture', createdAt: date, updatedAt: date }
const link: FormLink = { id: 'lnk_fixture', formId: form.id, status: 'active', slug: form.slug, kind: 'public',
  recipient: null, prefill: {}, lockedKeys: [], opensAt: null, closesAt: null, maxSubmissions: null, usedCount: 0,
  createdAt: date, updatedAt: date, publicUrl: 'https://forms.example.test/f/team/fixture', etag: '"fixture"' }

test('copies the selected display mode and escapes form metadata in shared embed code', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  const request = vi.fn<typeof globalThis.fetch>(async () => Response.json({ items: [link], nextCursor: null }))
  vi.stubGlobal('fetch', request)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <FormShareDialog form={form} />
  </TenantScope></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await page.getByRole('tab', { name: 'Embed', exact: true }).click()
    await page.getByRole('combobox', { name: 'Display' }).click()
    await page.getByRole('option', { name: 'Side panel' }).click()
    const field = page.getByRole('textbox', { name: 'Embed code' })
    await expect.element(field).toHaveValue([
      '<script src="https://forms.example.test/embed.js" async></script>',
      '<wrongform-form',
      '  src="https://forms.example.test/f/team/fixture"',
      '  mode="slider"',
      '  title="R&amp;D &quot;trial&quot; &lt;check&gt;"',
      '  lang="en"',
      '></wrongform-form>',
    ].join('\n'))
    await page.getByRole('button', { name: 'Copy code' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Embed code copied.')
    expect(clipboard).toHaveBeenCalledOnce()
  } finally { root.unmount(); host.remove(); clipboard.mockRestore(); vi.unstubAllGlobals() }
})
