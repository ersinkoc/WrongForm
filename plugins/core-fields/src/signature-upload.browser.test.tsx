import type { FileRef, UploadApi } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { SignatureControl } from './signature-control.js'
import { signatureField } from './types/signature.js'

const original = { fileId: 'original', name: 'signature.png', mime: 'image/png', size: 12 }

function Fixture({ uploads }: { readonly uploads: UploadApi }) {
  const [value, setValue] = useState<FileRef | null>(original)
  const props = signatureField.propsSchema.parse({})
  return <main><label htmlFor="sign" id="sign-label">Signature</label>
    <SignatureControl props={props} value={value} state={{ visible: true, enabled: true, readonly: false, value, issues: [], required: false }}
      mode="fill" locale="en" t={key => key} onChange={setValue} onBlur={() => {}}
      ids={{ input: 'sign', label: 'sign-label', description: 'sign-description', error: 'sign-error' }}
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/signature', typeVersion: 1, props, layout: { span: 12 }, key: 'sign' }}
      uploads={uploads} dataSource={async () => []} />
  </main>
}

test('retries the same captured signature and removes the sealed replacement by its file ID', async () => {
  const remove = vi.fn<NonNullable<UploadApi['remove']>>().mockResolvedValue(undefined)
  const captures: { file: File; old: string | undefined }[] = []
  const uploads: UploadApi = {
    remove,
    async upload(file, options) {
      captures.push({ file, old: options?.replaceFileId })
      if (captures.length === 1) throw new Error('Temporary service error')
      return { fileId: 'replacement', name: file.name, size: file.size, mime: file.type }
    },
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Fixture uploads={uploads} />))
    await page.getByRole('button', { name: 'form.replaceSignature' }).click()
    await page.getByRole('tab', { name: 'form.typeSignature' }).click()
    await page.getByRole('textbox', { name: 'form.signatureName' }).fill('Sample Person')
    await page.getByRole('button', { name: 'form.saveSignature' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('form.signatureSaveFailed')
    await page.getByRole('button', { name: 'form.retryFileTransfer' }).click()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    expect(captures.map(capture => capture.old)).toEqual(['original', 'original'])
    expect(captures[0]?.file).toBe(captures[1]?.file)
    expect(captures[0]?.file.type).toBe('image/png')
    await page.getByRole('button', { name: 'form.removeSignature' }).click()
    expect(remove).toHaveBeenCalledWith('replacement')
    await expect.element(page.getByRole('button', { name: 'form.addSignature' })).toHaveFocus()
  } finally { root.unmount(); host.remove() }
})

test('announces scan progress and keeps the previous signature when the replacement is refused', async () => {
  const remove = vi.fn<NonNullable<UploadApi['remove']>>().mockResolvedValue(undefined)
  let rejectScan: (() => void) | undefined
  const uploads: UploadApi = {
    remove,
    async upload(_file, options) {
      expect(options?.waitForScan).toBe(true)
      options?.onScanPending?.()
      return new Promise((_resolve, reject) => {
        rejectScan = () => reject(new Error('Fixture scan refusal'))
      })
    },
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<Fixture uploads={uploads} />))
    await page.getByRole('button', { name: 'form.replaceSignature' }).click()
    await page.getByRole('tab', { name: 'form.typeSignature' }).click()
    await page.getByRole('textbox', { name: 'form.signatureName' }).fill('Sample Person')
    await page.getByRole('button', { name: 'form.saveSignature' }).click()
    await expect.element(page.getByRole('button', { name: 'form.scanningFile' })).toBeDisabled()
    if (!rejectScan) expect.unreachable('Missing scan fixture')
    rejectScan()
    await expect.element(page.getByRole('alert')).toHaveTextContent('form.signatureSaveFailed')
    await page.getByRole('button', { name: 'form.cancelSignature' }).click()
    await page.getByRole('button', { name: 'form.removeSignature' }).click()
    expect(remove).toHaveBeenCalledWith(original.fileId)
  } finally {
    root.unmount()
    host.remove()
  }
})
