import { createHttpBuilderTransport } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { Publication } from './publication.js'

const schema: FormSchema = {
  schemaVersion: 1, nodes: {}, variables: [], plugins: {}, pages: [{ id: 'pg_01', children: [] }],
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single', saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 },
    limits: { onePer: 'none' }, antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

test('shows and focuses a publication result after reopening the dialog', async () => {
  await page.viewport(390, 844)
  const formId = 'frm_' + '0'.repeat(26)
  const shareHref = `/admin/forms/${formId}?share=1`
  const onPublished = vi.fn()
  let respond: (response: Response) => void = () => expect.unreachable('Expected the publication promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const fetch = vi.fn<typeof globalThis.fetch>(async () => pending)
  const { publishDraft } = createHttpBuilderTransport({ tenantId: 'tnt_' + '0'.repeat(26), formId, fetch })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<Publication publish={publishDraft} rev={7} disabled={false} nodes={schema.nodes}
    retention={undefined} label={() => ''} locate={() => {}} focusField={() => false} onPublished={onPublished} shareHref={shareHref} t={key => key} />))
  try {
    const publish = page.getByRole('button', { name: 'builder.publish', exact: true })
    const dialog = page.getByRole('dialog', { name: 'builder.publishTitle' })
    const notes = dialog.getByLabelText('builder.publishNotes')
    await publish.click()
    await notes.fill('Review complete')
    await dialog.getByRole('button', { name: 'builder.publishVersion', exact: true }).click()
    await expect.element(dialog.getByRole('button', { name: 'builder.publishing', exact: true })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(publish).toHaveFocus()
    respond(Response.json({
      id: 'fv_' + '0'.repeat(26), formId, version: 3, draftRev: 7, notes: 'Review complete', publishedBy: 'fixture',
      publishedAt: '2026-12-19T00:00:00Z', schema, schemaHash: '0'.repeat(64), pluginLock: {}, warnings: [],
    }, { status: 201 }))
    await expect.poll(() => onPublished.mock.calls.length).toBe(1)

    await userEvent.keyboard('{Enter}')
    await expect.element(dialog.getByRole('status')).toHaveTextContent('builder.publishedVersion')
    await expect.element(dialog.getByRole('status')).toHaveFocus()
    const share = dialog.getByRole('link', { name: 'share.open' })
    await userEvent.keyboard('{Tab}')
    await expect.element(share).toHaveFocus()
    await expect.element(share).toHaveAttribute('href', shareHref)
    expect(fetch).toHaveBeenCalledTimes(1)

    await userEvent.keyboard('{Escape}')
    await expect.element(publish).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(notes).toHaveValue('')
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally { root.unmount(); host.remove() }
})
