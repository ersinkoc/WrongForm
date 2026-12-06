import { I18nProvider } from '@oxog/i18n-react'
import type { PdfOverlayDraft } from '@wrongform/plugin-sdk/client'
import type { AccountProfile } from '@wrongform/sdk'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope, useCreationKey } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { overlayHasUnsavedChanges, OverlayPublication } from './overlay-publication.js'
import type { OverlayPublicationDraft } from './overlay-publication.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: [], workspaces: {} },
}
const formId = 'frm_01M96AJ50E0RPA5YPNEPKYMAKG'
const fileId = 'fil_01M96AJ50E0RPA5YPNEPKYMAKG'
const templateId = 'dt_01M96AJ50E0RPA5YPNEPKYMAKG'
const templatePath = '/api/v1/document-templates'
const pages = [{ index: 0, widthPt: 595, heightPt: 842 }]
const mappings: PdfOverlayDraft['mappings'] = new Map()
const position = (xPt: number): PdfOverlayDraft['placements'] => [{
  id: 'box', page: 0, rect: { xPt, yPt: 40, widthPt: 30, heightPt: 20 }, binding: { kind: 'field', key: 'name' },
}]

function Fixture() {
  const [draft, setDraft] = useState<OverlayPublicationDraft>()
  const [xPt, setPosition] = useState(20)
  const creationKey = useCreationKey()
  const placements = position(xPt)
  return <>
    <OverlayPublication formId={formId} fileId={fileId} sourceName="Application.pdf" pages={pages}
      placements={placements} mappings={mappings} locale="en" serialize={draft => ({ placements: draft.placements })}
      draft={draft} changeDraft={update => setDraft(current => update(current ?? {}))} creationKey={creationKey} />
    <button type="button" onClick={() => setPosition(30)}>Move preview box</button>
    <p>{overlayHasUnsavedChanges(placements, mappings, draft) ? 'Edits pending' : 'Edits published'}</p>
  </>
}

test('retries the first publication and keeps edits made while the version was saving', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const first: string[] = []
  let resolveResponse: (response: Response) => void = () => expect.unreachable('Expected the publication promise')
  const pending = new Promise<Response>(resolve => { resolveResponse = resolve })
  const requests = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    const headers = new Headers(init?.headers)
    const received = JSON.parse(String(init?.body))
    const record = { id: templateId, formId, kind: 'overlay', name: received.name, definition: received.definition }
    if (path === templatePath && init?.method === 'POST') {
      expect(received).toMatchObject({ kind: 'overlay', formId, definition: { placements: position(20) } })
      first.push(headers.get('Idempotency-Key') ?? '')
      if (first.length === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
      return pending
    }
    expect(path).toBe(templatePath + '/' + templateId)
    expect(init?.method).toBe('PATCH')
    expect(headers.get('If-Match')).toBe('"version-1"')
    expect(received).toMatchObject({ definition: { placements: position(30) } })
    return Response.json({ ...record, version: 2 }, { headers: { ETag: '"version-2"' } })
  })
  vi.stubGlobal('fetch', requests)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <Fixture />
    </TenantScope></I18nProvider>))
    const publish = page.getByRole('button', { name: 'Publish template', exact: true })
    await expect.element(page.getByRole('textbox', { name: 'Template name' })).toHaveValue('Application')
    await publish.click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    await publish.click()
    await expect.poll(() => first.length).toBe(2)
    expect(first[0]).toMatch(/^[a-f0-9-]{36}$/u)
    expect(first[1]).toBe(first[0])
    await page.getByRole('button', { name: 'Move preview box' }).click()
    resolveResponse(Response.json({ id: templateId, formId, kind: 'overlay', name: 'Application', version: 1,
      definition: { placements: position(20) } }, { status: 201, headers: { ETag: '"version-1"' } }))
    const update = page.getByRole('button', { name: 'Publish new version' })
    await expect.element(update).toBeEnabled()
    await expect.element(page.getByText('Edits pending', { exact: true })).toBeVisible()
    await update.click()
    await expect.element(page.getByText('Edits published', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('status')).toHaveTextContent('Version published · v2')
    await expect.element(page.getByRole('button', { name: 'Download PDF preview' })).toBeEnabled()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
