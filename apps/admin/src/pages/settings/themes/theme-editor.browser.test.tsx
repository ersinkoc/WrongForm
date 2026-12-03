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

test('uploads a private theme image, previews both placements and saves the selection', async () => {
  const locationBefore = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/themes?theme=thm_fixture')
  const theme = themePath + '/thm_fixture'
  const assetUrl = '/files/signed-theme-image'
  const id = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
  const canvas = document.createElement('canvas')
  canvas.width = 3
  canvas.height = 2
  const image = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob ?? expect.unreachable('PNG creation failed'))))
  const file = new File([image], 'Brand.png', { type: 'image/png' })
  const ref = { fileId: id, name: file.name, size: image.size, mime: 'image/png' }
  const headers = { ETag: '"theme-fixture"' }
  let record = { id: 'thm_fixture', name: 'Workspace theme', tokens: {}, logoFileId: null as string | null,
    customCss: null, archivedAt: null, updatedAt: timestamp, createdAt: timestamp }
  let uploaded = false
  const patches: unknown[] = []
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    const requestHeaders = new Headers(init?.headers)
    if (url.pathname === assetUrl) {
      expect(init?.credentials).toBe('omit')
      expect(requestHeaders.has('x-wf-tenant')).toBe(false)
      return new Response(image, { headers: { 'Content-Type': image.type } })
    }
    expect(requestHeaders.get('x-wf-tenant')).toBe('tenant')
    if (url.pathname === theme + '/media') {
      if (init?.method !== 'POST') return Response.json({ items: uploaded ? [ref] : [], nextCursor: null })
      expect(requestHeaders.get('idempotency-key')).toBeTruthy()
      expect(requestHeaders.get('x-wf-filename')).toBe(file.name)
      expect(init.body).toBe(file)
      uploaded = true
      return Response.json({ status: 'clean', file: ref }, { status: 201 })
    }
    if (url.pathname === theme + '/media/' + id + '/url') {
      return Response.json({ url: new URL(assetUrl, location.origin).href, expiresAt: timestamp })
    }
    expect(url.pathname).toBe(theme)
    if (init?.method === 'PATCH') {
      expect(requestHeaders.get('if-match')).toBe(headers.ETag)
      const patch: Partial<typeof record> = JSON.parse(String(init.body))
      patches.push(patch)
      record = { ...record, ...patch }
    }
    return Response.json(record, { headers })
  })
  const unmount = mount(<ThemeSettings />, request)
  const library = page.getByRole('dialog', { name: 'Image library' })
  const placement = (name: string) => page.getByRole('group', { name, exact: true })
  try {
    await page.getByRole('tab', { name: 'Images' }).click()
    const logo = placement('Logo')
    const chooseLogo = logo.getByRole('button', { name: 'Choose image' })
    const trigger = chooseLogo.element()
    if (trigger instanceof HTMLElement) trigger.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(library.getByText('No images yet.')).toBeInTheDocument()
    const input = document.querySelector('input[type="file"]')
    if (!(input instanceof HTMLInputElement)) expect.unreachable('Expected the image file input')
    const data = new DataTransfer()
    data.items.add(file)
    input.files = data.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await library.getByRole('button', { name: 'Use image' }).click()
    await expect.poll(() => document.querySelector('[data-wf-theme-image="logo"] canvas')?.getAttribute('data-preview-width')).toBe('3')

    const background = placement('Background image')
    await background.getByRole('button', { name: 'Choose image' }).click()
    await library.getByRole('button', { name: file.name }).click()
    await library.getByRole('button', { name: 'Use image' }).click()
    await expect.poll(() => document.querySelector('[data-wf-theme-image="background"] canvas')?.getAttribute('data-preview-width')).toBe('3')
    await expect.element(page.getByRole('heading', { name: 'Palette contrast' })).toBeInTheDocument()

    const save = page.getByRole('button', { name: 'Save changes' })
    await save.click()
    await expect.element(page.getByText('Theme saved.')).toBeInTheDocument()
    expect(patches).toEqual([{ logoFileId: id, tokens: { layout: { background: { kind: 'image', value: id } } } }])

    await logo.getByRole('button', { name: 'Remove image' }).click()
    await background.getByRole('button', { name: 'Remove image' }).click()
    await save.click()
    await expect.element(page.getByText('Theme saved.')).toBeInTheDocument()
    expect(patches[1]).toEqual({ logoFileId: null, tokens: {} })
    expect(document.querySelector('[data-wf-theme-image]')).toBeNull()
  } finally { unmount(); history.replaceState(null, '', locationBefore) }
})
