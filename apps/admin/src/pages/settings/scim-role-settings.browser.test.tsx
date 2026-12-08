import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ScimSettings } from './scim-settings.js'

test('searches and prioritizes directory groups without losing stored workspace grants', async () => {
  await page.viewport(390, 844)
  const base = '/api/v1/tenant/'
  const first = { id: 'scg_' + '0'.repeat(26), displayName: 'Reviewers' }
  const second = { id: 'scg_' + '1'.repeat(26), displayName: 'Builders' }
  const workspaceGrants = [{ workspaceId: 'ws_' + '0'.repeat(26), permissions: ['forms:read'] }]
  const original = { equals: first.id, roleKey: 'viewer', workspaceGrants }
  let mapping: unknown = { rules: [original] }
  let revision = '"mapping-1"'
  const queries: string[] = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url)
    if (path === base + 'scim-role-mapping') {
      if (init?.method === 'PUT') {
        expect(new Headers(init.headers).get('if-match')).toBe(revision)
        mapping = JSON.parse(String(init.body))
        revision = '"mapping-2"'
      }
      return Response.json(mapping, { headers: { ETag: revision } })
    }
    if (path === base + 'scim-role-options') return Response.json({
      items: [{ id: 'rol_1', key: 'viewer', name: 'Viewer' }, { id: 'rol_2', key: 'builder', name: 'Builder' }], nextCursor: null,
    })
    if (path === base + 'scim-groups/' + first.id) return Response.json(first)
    if (path === base + 'scim-groups/' + second.id) return Response.json(second)
    if (path.startsWith(base + 'scim-groups')) {
      queries.push(path)
      return Response.json({ items: path.includes('?q=Build') ? [second] : [first], nextCursor: null })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><ScimSettings /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Directory role mapping' }).click()
    await expect.element(page.getByText('Reviewers', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Add directory group' }).click()
    await page.getByRole('searchbox', { name: 'Search directory groups' }).fill('Build')
    await page.getByRole('button', { name: 'Builders' }).click()
    expect(queries.some(path => path.includes('?q=Build'))).toBe(true)
    const builder = page.getByRole('listitem').filter({ hasText: 'Builders' })
    await builder.getByRole('combobox', { name: 'Organization role' }).click()
    await page.getByRole('option', { name: 'Builder', exact: true }).click()
    await builder.getByRole('button', { name: 'Move rule up' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Directory role mapping saved.')
    expect(mapping).toEqual({ rules: [{ equals: second.id, roleKey: 'builder' }, original] })
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
