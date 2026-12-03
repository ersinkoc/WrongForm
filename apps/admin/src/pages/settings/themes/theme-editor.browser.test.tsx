import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, FormMetadata } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { FormThemePicker } from '../../forms/theme-picker.js'
import ThemeSettings from './index.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['themes:manage', 'forms:edit'], workspaces: {} },
}
const themePath = '/api/v1/themes'
const timestamp = '2026-12-03T08:30:00Z'
const form: FormMetadata = { id: 'frm_fixture', workspaceId: 'ws_fixture', slug: 'fixture', title: 'Fixture',
  status: 'published', draftRev: 4, currentVersionId: 'fv_fixture', themeId: null,
  createdBy: 'usr_fixture', createdAt: timestamp, updatedAt: timestamp }

function mount(content: ReactNode, fetch: typeof globalThis.fetch) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', fetch)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>{content}</TenantScope></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

test('previews theme changes and saves only CSS that passes validation', async () => {
  const locationBefore = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/themes?new=1')
  const valid = ':scope { --demo-accent: teal; }'
  let created: Record<string, unknown> | undefined
  const headers = { ETag: '"theme-fixture"' }
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === themePath + '/validate-css') {
      const { css } = JSON.parse(String(init?.body)) as { css: string }
      if (css !== valid) return Response.json({ code: 'validation.theme_css',
        issues: [{ path: ['css', 0], code: 'unsafe_rule', message: 'Unsupported form CSS' }] }, { status: 422 })
      return Response.json({ css: '.wf-form { --demo-accent: teal; }' })
    }
    if (init?.method === 'POST' && url.pathname === themePath) {
      expect(new Headers(init.headers).get('idempotency-key')).toBeTruthy()
      expect(new Headers(init.headers).get('x-wf-tenant')).toBe('tenant')
      created = { ...JSON.parse(String(init.body)), id: 'thm_fixture', logoFileId: null, archivedAt: null, updatedAt: timestamp, createdAt: timestamp }
      return Response.json(created, { status: 201, headers })
    }
    expect(url.pathname).toBe(themePath + '/thm_fixture')
    return Response.json(created, { headers })
  })
  const unmount = mount(<ThemeSettings />, request)
  try {
    await page.getByRole('textbox', { name: 'Theme name' }).fill('Workspace theme')
    await page.getByRole('textbox', { name: 'Accent', exact: true }).fill('#ffffff')
    await expect.element(page.getByText('1:1 · below 4.5:1')).toBeInTheDocument()
    const dark = page.getByRole('radio', { name: 'Dark', exact: true })
    await dark.click()
    await expect.poll(() => document.querySelector('[data-wf-theme-preview]')?.getAttribute('data-wf-theme')).toBe('dark')
    await page.getByRole('radio', { name: 'Light', exact: true }).click()
    const colors = page.getByRole('tab', { name: 'Colors' }).element()
    if (colors instanceof HTMLElement) colors.focus()
    await userEvent.keyboard('{End}')
    await expect.element(page.getByRole('tab', { name: 'Custom CSS' })).toHaveAttribute('aria-selected', 'true')
    const css = page.getByRole('textbox', { name: 'CSS for the form' })
    await css.fill('@import "https://example.test/unsafe.css";')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Check the CSS near character 1.')
    await expect.element(page.getByRole('button', { name: 'New theme', exact: true })).toBeDisabled()
    await css.fill(valid)
    await expect.element(page.getByText('CSS is ready to preview.')).toBeInTheDocument()
    const preview = document.querySelector('.wf-form') ?? expect.unreachable('Missing form preview')
    expect(getComputedStyle(preview).getPropertyValue('--demo-accent').trim()).toBe('teal')
    expect(getComputedStyle(document.documentElement).getPropertyValue('--demo-accent')).toBe('')
    await page.getByRole('button', { name: 'New theme', exact: true }).click()
    await expect.element(page.getByRole('heading', { name: 'Workspace theme' })).toBeInTheDocument()
    expect(created).toMatchObject({ name: 'Workspace theme', tokens: { colors: { light: { primary: '#ffffff' } } }, customCss: valid })
  } finally { unmount(); history.replaceState(null, '', locationBefore) }
})

test('assigns a theme from the form dialog without changing its published version', async () => {
  const assigned = { ...form, themeId: 'thm_fixture' }
  const onChange = vi.fn()
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (init?.method === 'GET') {
      expect(url.pathname).toBe('/api/v1/forms/frm_fixture/theme-options')
      return Response.json({ items: [{ id: 'thm_fixture', name: 'Workspace theme' }], nextCursor: null, selected: null })
    }
    expect(url.pathname).toBe('/api/v1/forms/frm_fixture')
    expect(init?.method).toBe('PATCH')
    expect(new Headers(init?.headers).get('if-match')).toBe('"fixture"')
    expect(JSON.parse(String(init?.body))).toEqual({ themeId: 'thm_fixture' })
    return Response.json(assigned, { headers: { ETag: '"updated"' } })
  })
  const unmount = mount(<FormThemePicker record={{ value: form, etag: '"fixture"' }} onChange={onChange} reload={() => undefined} />, request)
  try {
    await page.getByRole('button', { name: 'Form theme' }).click()
    const dialog = page.getByRole('dialog', { name: 'Form theme' })
    await dialog.getByRole('combobox', { name: 'Theme' }).click()
    await page.getByRole('option', { name: 'Workspace theme' }).click()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Form theme saved.')
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ value: assigned, etag: '"updated"' })
  } finally { unmount() }
})
