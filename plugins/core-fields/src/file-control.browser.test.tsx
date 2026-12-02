import type { FileRef, UploadApi } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FileControl } from './file-control.js'

function sample(uploads: UploadApi) {
  function Attachment() {
    const [value, setValue] = useState<FileRef[]>([])
    const props = { maxSizeMb: 1, maxFiles: 3, accept: [] }
    return <main><label htmlFor="receipt" id="receipt-label">Receipt</label>
      <FileControl props={props} value={value} state={{ visible: true, enabled: true, readonly: false, required: false, value, issues: [] }}
        mode="fill" locale="en" t={key => key} onChange={next => setValue(next ?? [])} onBlur={() => {}}
        ids={{ input: 'receipt', label: 'receipt-label', description: 'receipt-description', error: 'receipt-error' }}
        node={{ id: 'nd_01', kind: 'field', type: 'core-fields/file', typeVersion: 1, props, layout: { span: 12 }, key: 'receipt' }}
        uploads={uploads} dataSource={async () => []} />
    </main>
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<Attachment />))
  return () => { root.unmount(); host.remove() }
}

function dragFiles(...files: File[]) {
  const data = new DataTransfer()
  for (const file of files) data.items.add(file)
  const drop = document.querySelector('[data-file-drop]') ?? expect.unreachable('Missing drop surface')
  drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
}

const ready = (file: File): FileRef => ({ fileId: file.name, size: file.size, mime: file.type, name: file.name })

test('presents server progress and cancels the active transfer from a keyboard-accessible button', async () => {
  const file = new File(['report'], 'report.txt', { type: 'text/plain' })
  let signal: AbortSignal | undefined
  const cancel = vi.fn<NonNullable<UploadApi['cancel']>>().mockResolvedValue(undefined)
  const cleanup = sample({ cancel, async upload(_file, options) {
    signal = options?.signal
    options?.onProgress?.(3, 6)
    await new Promise<void>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Canceled', 'AbortError')), { once: true }))
    return ready(file)
  } })
  try {
    dragFiles(file)
    const progress = page.getByRole('progressbar', { name: 'form.fileTransferProgress' })
    await expect.element(progress).toHaveAttribute('value', '3')
    await expect.element(progress).toHaveAttribute('max', '6')
    await page.getByRole('button', { name: 'form.cancelFileTransfer' }).click()
    await expect.poll(() => signal?.aborted).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    await expect.element(page.getByRole('button', { name: 'form.chooseFiles' })).toBeEnabled()
    await expect.element(progress).not.toBeInTheDocument()
  } finally { cleanup() }
})

test('keeps already attached files and retries the remaining selected object', async () => {
  const first = new File(['one'], 'alpha.txt', { type: 'text/plain' })
  const second = new File(['two'], 'beta.txt', { type: 'text/plain' })
  const sent: File[] = []
  const cleanup = sample({ async upload(file) {
    sent.push(file)
    if (sent.length === 2) throw new Error('Temporary service error')
    return ready(file)
  } })
  try {
    dragFiles(first, second)
    await expect.element(page.getByRole('alert')).toHaveTextContent('form.fileAttachFailed')
    await expect.element(page.getByText('alpha.txt', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'form.retryFileTransfer' }).click()
    await expect.element(page.getByText('beta.txt', { exact: true })).toBeVisible()
    expect(sent[1]).toBe(sent[2])
    expect(sent.map(file => file.name)).toEqual(['alpha.txt', 'beta.txt', 'beta.txt'])
  } finally { cleanup() }
})
