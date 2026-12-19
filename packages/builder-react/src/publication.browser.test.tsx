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

test.each(['stale draft', 'interrupted response'] as const)('keeps retention tied to the publication review after a %s', async mode => {
  const formId = 'frm_' + '0'.repeat(26)
  const interrupted = mode === 'interrupted response'
  const fetch = vi.fn<typeof globalThis.fetch>()
  if (interrupted) fetch.mockRejectedValueOnce(new TypeError('Fixture connection interrupted'))
  else fetch.mockResolvedValueOnce(Response.json({ code: 'conflict.stale' }, { status: 409 }))
  fetch.mockResolvedValueOnce(Response.json({
    id: 'fv_' + '0'.repeat(26), formId, version: 3, draftRev: interrupted ? 7 : 8, notes: 'Review complete', publishedBy: 'fixture',
    publishedAt: '2026-12-19T00:00:00Z', schema, schemaHash: '0'.repeat(64), pluginLock: {}, warnings: [],
  }, { status: 201 }))
  const { publishDraft } = createHttpBuilderTransport({ tenantId: 'tnt_' + '0'.repeat(26), formId, fetch })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  function render(rev: number, retention: FormSchema['settings']['retention'], disabled = false) {
    flushSync(() => root.render(<Publication publish={publishDraft} rev={rev} disabled={disabled} nodes={schema.nodes}
      retention={retention} label={() => ''} locate={() => {}} focusField={() => false} onPublished={() => {}}
      t={(key, values) => values?.days === undefined ? key : key + ' ' + values.days} />))
  }
  try {
    render(7, { action: 'anonymize', afterDays: 30 })
    await page.getByRole('button', { name: 'builder.publish', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'builder.publishTitle' })
    const notes = dialog.getByLabelText('builder.publishNotes')
    const publish = dialog.getByRole('button', { name: 'builder.publishVersion', exact: true })
    const latest = dialog.getByRole('button', { name: 'builder.publishReviewLatest', exact: true })
    const originalRetention = dialog.getByText('builder.publishRetention.anonymize 30', { exact: true })
    const newerRetention = dialog.getByText('builder.publishRetention.delete 90', { exact: true })
    await expect.element(originalRetention).toBeVisible()
    await notes.fill('Review complete')
    await publish.click()
    if (interrupted) {
      await expect.element(dialog.getByRole('alert')).toHaveTextContent('builder.publishRetry')
      render(8, { action: 'delete', afterDays: 90 })
      await expect.element(originalRetention).toBeVisible()
      await expect.element(newerRetention).not.toBeInTheDocument()
      await expect.element(latest).not.toBeInTheDocument()
      await expect.element(notes).toBeDisabled()
    } else {
      await expect.element(dialog.getByRole('status')).toHaveTextContent('builder.publishWaitingForDraft')
      await expect.element(latest).toBeDisabled()
      render(8, { action: 'delete', afterDays: 90 }, true)
      await expect.element(latest).toBeDisabled()
      await expect.element(originalRetention).toBeVisible()
      render(8, { action: 'delete', afterDays: 90 })
      await expect.element(publish).toBeDisabled()
      await latest.click()
      await expect.element(notes).toHaveFocus()
      await expect.element(notes).toHaveValue('Review complete')
      await expect.element(newerRetention).toBeVisible()
      await expect.element(originalRetention).not.toBeInTheDocument()
      expect(fetch).toHaveBeenCalledTimes(1)
    }
    await publish.click()
    await expect.element(dialog.getByRole('status')).toHaveTextContent('builder.publishedVersion')
    expect(fetch.mock.calls.map(([, request]) => JSON.parse(String(request?.body)))).toEqual([
      { expectedDraftRev: 7, notes: 'Review complete' },
      { expectedDraftRev: interrupted ? 7 : 8, notes: 'Review complete' },
    ])
    const keys = fetch.mock.calls.map(([, request]) => new Headers(request?.headers).get('idempotency-key'))
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[0] === keys[1]).toBe(interrupted)
  } finally { root.unmount(); host.remove() }
})
