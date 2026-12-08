import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ResponseNote } from './response-note.js'

test('searches and selects a teammate, preserving the note and mention through retry', async () => {
  const id = 'sub_' + '1'.repeat(26)
  const member = { id: 'usr_' + '2'.repeat(26), name: 'Ada Review' }
  const notified = vi.fn()
  const keys: (string | null)[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/submissions/' + id + '/notes/mentions') {
      return Response.json({ items: url.searchParams.get('q') === 'Ada' ? [member] : [] })
    }
    expect(url.pathname).toBe('/api/v1/submissions/' + id + '/notes')
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'Please review', mentionUserIds: [member.id] })
    keys.push(new Headers(init?.headers).get('idempotency-key'))
    return keys.length === 1 ? Response.json({ code: 'conflict.stale' }, { status: 409 })
      : Response.json({ id: 'evt_' + '3'.repeat(26), createdAt: '2026-03-16T12:15:00Z' }, { status: 201 })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <ResponseNote id={id} onAdded={notified} />
    </ApiProvider></I18nProvider>))
    const note = page.getByRole('textbox', { name: 'Team note', exact: true })
    await note.fill('Please review')
    await page.getByRole('button', { name: 'Mention teammate', exact: true }).click()
    await page.getByRole('searchbox', { name: 'Find a teammate', exact: true }).fill('Ada')
    const picker = page.getByRole('combobox', { name: 'Choose teammate', exact: true })
    await expect.element(picker).toBeVisible()
    const control = picker.element()
    if (control instanceof HTMLElement) control.focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByRole('option', { name: 'Ada Review', exact: true })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    const mention = page.getByRole('button', { name: 'Remove mention for Ada Review', exact: true })
    await expect.element(mention).toBeVisible()
    const save = page.getByRole('button', { name: 'Add note', exact: true })
    await save.click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(note).toHaveValue('Please review')
    await expect.element(mention).toBeVisible()
    await save.click()
    await expect.poll(() => notified.mock.calls.length).toBe(1)
    await expect.element(note).toHaveValue('')
    await expect.element(mention).not.toBeInTheDocument()
    expect(keys[0]).toBeTruthy()
    expect(keys).toEqual([keys[0], keys[0]])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
