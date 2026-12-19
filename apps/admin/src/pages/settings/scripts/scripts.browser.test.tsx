import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, TenantScriptSummary } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import Scripts from './index.js'

vi.mock('../../../router.js', async importOriginal => {
  const router = await importOriginal<typeof import('../../../router.js')>()
  return { ...router, navigate(href: string) {
    // Keep the mocked API on this document. The packaged browser test covers native navigation.
    history.pushState(null, '', router.adminPath(href))
    window.dispatchEvent(new PopStateEvent('popstate'))
  } }
})

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['tenant:manage'], workspaces: {} },
}
const base = '/api/v1/tenant/scripts'
const createdAt = '2026-12-03T08:30:00Z'
const id = 'tsc_' + 'A'.repeat(26)
const original = 'export default function (args, ctx) {\n  return args\n}\n'
const draft = 'export default function (args, ctx) {\n  return ctx.round(args, 2)\n}\n'

test('creates a script, preserves source after a stale save, and opens an earlier read-only version on mobile', async () => {
  await page.viewport(390, 844)
  const current = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/scripts')
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let script: TenantScriptSummary | undefined
  let source = original
  let tag = '"initial"'
  let forceConflict = true
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname } = new URL(String(input), location.origin)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    const version = (version: number, versionSource?: string) => ({
      version, sourceHash: 'a'.repeat(64), createdAt, ...(versionSource && { source: versionSource }),
    })
    const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { ETag: tag } })
    if (pathname === base) {
      if (init?.method !== 'POST') return Response.json({ items: script ? [script] : [], nextCursor: null })
      expect(headers.get('Idempotency-Key')).toBeTruthy()
      expect(JSON.parse(String(init.body))).toEqual({ kind: 'function', name: 'round_price', source: original })
      script = { id, kind: 'function', name: 'round_price', status: 'draft', createdAt, updatedAt: createdAt, latestVersion: 1 }
      return reply(script, 201)
    }
    if (pathname === base + '/preview') {
      expect(JSON.parse(String(init?.body))).toEqual({ source: draft, inputJson: '9.987', locale: 'en' })
      return reply({ ok: true, outputJson: '9.99' })
    }
    if (!script) throw new Error('Expected a script draft')
    if (pathname === base + '/' + id) return reply({ script, latest: version(script.latestVersion, source) })
    if (pathname === base + '/' + id + '/versions/1') return reply(version(1, original))
    if (pathname === base + '/' + id + '/activation') {
      expect(headers.get('If-Match')).toBe('"saved"')
      expect(JSON.parse(String(init?.body))).toEqual({ version: 1 })
      script = { ...script, status: 'active', activeVersion: 1 }
      tag = '"activated"'
      return reply(script)
    }
    if (pathname === base + '/' + id + '/versions') {
      if (init?.method !== 'POST') return Response.json({ items: script.latestVersion === 1 ? [version(1)] : [version(script.latestVersion), version(1)], nextCursor: null })
      expect(JSON.parse(String(init.body))).toEqual({ source: draft })
      if (forceConflict) {
        expect(headers.get('If-Match')).toBe('"initial"')
        forceConflict = false
        script = { ...script, latestVersion: 2 }
        source = 'export default () => 5'
        tag = '"remote"'
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      expect(headers.get('If-Match')).toBe('"remote"')
      script = { ...script, latestVersion: 3 }
      source = draft
      tag = '"saved"'
      return reply(script, 201)
    }
    throw new Error('Unexpected request in the script editor test')
  })
  vi.stubGlobal('fetch', send)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Scripts /></TenantScope></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'New script' }).click()
    await page.getByRole('textbox', { name: 'Script name' }).fill('round_price')
    await page.getByRole('button', { name: 'Create draft' }).click()
    await expect.element(page.getByRole('heading', { name: 'round_price' })).toBeVisible()
    const editor = page.getByRole('textbox', { name: 'JavaScript source' })
    await editor.fill(draft)
    await page.getByRole('button', { name: 'Test script' }).click()
    const preview = page.getByRole('dialog', { name: 'Test script' })
    await preview.getByRole('textbox', { name: 'JSON input' }).fill('9.987')
    await preview.getByRole('button', { name: 'Run test' }).click()
    await expect.element(preview.getByText('9.99', { exact: true })).toBeVisible()
    await preview.getByRole('button', { name: 'Close' }).click()
    await page.getByRole('button', { name: 'Save new version' }).click()
    await expect.element(page.getByRole('button', { name: 'Load latest version' })).toBeVisible()
    await expect.element(editor).toHaveValue(draft)
    await page.getByRole('button', { name: 'Load latest version' }).click()
    await expect.element(page.getByRole('button', { name: 'Version 2' })).toBeVisible()
    await expect.element(editor).toHaveValue(draft)
    await page.getByRole('button', { name: 'Save new version' }).click()
    await expect.element(page.getByText('Version 3 saved.')).toBeVisible()
    const localWork = draft + '// unsaved work'
    await editor.fill(localWork)
    await page.getByRole('button', { name: 'Version 1' }).click()
    const version = page.getByRole('dialog', { name: 'Version 1' })
    await expect.element(version.getByRole('textbox', { name: 'JavaScript source' })).toHaveValue(original)
    await expect.element(version.getByRole('textbox', { name: 'JavaScript source' })).toHaveAttribute('readonly')
    await version.getByRole('button', { name: 'Activate version 1' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Activate version 1?' })
    await confirm.getByRole('button', { name: 'Activate', exact: true }).click()
    await version.getByRole('button', { name: 'Close' }).click()
    await expect.element(page.getByText('Active version 1', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Draft version 3', { exact: true })).toBeVisible()
    await expect.element(editor).toHaveValue(localWork)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', current) }
})
