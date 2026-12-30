import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { AiTemplateDialog } from './ai-template.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['ai:use'], workspaces: {} },
}
const formId = 'frm_01M96AJ50E0RPA5YPNEPKYMAKG'
const definition = { paper: 'A4', body: [{ type: 'heading', level: 1, content: { tr: 'Başvuru' } }] }

function Fixture({ apply }: { readonly apply: (definition: Record<string, unknown>) => void }) {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={opener} onClick={() => setOpen(true)}>New template</Button>
    <AiTemplateDialog formId={formId} rev={9} documentLocale="tr" locale="en" open={open}
      onOpenChange={setOpen} opener={opener} apply={next => { apply(next); setOpen(false) }} />
  </>
}

test('cancels the request when closed and only opens a proposed layout on explicit approval', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const apply = vi.fn()
  const signals: AbortSignal[] = []
  const instruction = 'Letterhead and one clear title'
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(new URL(String(input), location.origin).pathname).toBe(`/api/v1/forms/${formId}/ai/template`)
    expect(JSON.parse(String(init?.body))).toEqual({ instruction, locale: 'tr', rev: 9 })
    const signal = init?.signal ?? expect.unreachable('Expected an abortable request')
    signals.push(signal)
    if (signals.length === 1) {
      return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    }
    return Response.json({ definition, rev: 9 })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <Fixture apply={apply} />
    </TenantScope></I18nProvider>))
    const entry = page.getByRole('button', { name: 'New template', exact: true })
    await entry.click()
    const dialog = page.getByRole('dialog', { name: 'Design with AI', exact: true })
    const prompt = dialog.getByRole('textbox', { name: 'Layout instructions', exact: true })
    await expect.element(prompt).toHaveFocus()
    const bounds = dialog.element().getBoundingClientRect()
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(390)
    const generate = dialog.getByRole('button', { name: 'Generate layout', exact: true })
    await expect.element(generate).toBeDisabled()
    await prompt.fill(instruction)
    await generate.click()
    await expect.poll(() => signals.length).toBe(1)
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true }).element()
    if (!(cancel instanceof HTMLElement)) expect.unreachable('Expected the cancel button')
    cancel.focus()
    await userEvent.keyboard('{Escape}')
    await expect.element(entry).toHaveFocus()
    expect(signals[0]?.aborted).toBe(true)
    expect(apply).not.toHaveBeenCalled()

    await userEvent.keyboard('{Enter}')
    await expect.element(prompt).toHaveValue('')
    await prompt.fill(instruction)
    await generate.click()
    const open = dialog.getByRole('button', { name: 'Open as new draft', exact: true })
    await expect.element(open).toHaveFocus()
    expect(apply).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await expect.element(entry).toHaveFocus()
    expect(apply).toHaveBeenCalledExactlyOnceWith(definition)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
