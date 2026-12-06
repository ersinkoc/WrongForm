import type { DraftPrintPreview, DraftPrintPreviewInput } from '@wrongform/builder-core/query'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { RasterPrintPreview } from './raster-preview.js'
import type { LoadDraftPrintPreview } from './raster-preview.js'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC'
const sheet = { page: 1, widthPt: 595.92, heightPt: 842.88, png }

test('cancels the older revision, renders the new pages and navigates them', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const requests: { input: DraftPrintPreviewInput; signal: AbortSignal; resolve(result: DraftPrintPreview): void }[] = []
  const load = vi.fn<LoadDraftPrintPreview>((input, signal) => new Promise(resolve => requests.push({ input, signal, resolve })))
  const render = (rev: number, pending: boolean) => flushSync(() => root.render(<RasterPrintPreview
    connection={{ rev, pending, load }} language="tr" scenario={{ name: 'Sample', values: { explanation: 'Sample response' } }}
    fallback={<p>Paper guide</p>} t={(key, parameters) => key + (parameters?.page ? ' ' + parameters.page : '')} />))
  try {
    render(0, false)
    await expect.poll(() => requests.length).toBe(1)
    render(1, true)
    expect(requests[0]?.signal.aborted).toBe(true)
    await expect.element(page.getByText('Paper guide')).toBeVisible()
    render(1, false)
    await expect.poll(() => requests.length).toBe(2)
    expect(requests[1]?.input).toEqual({ rev: 1, locale: 'tr', sampleValues: { explanation: 'Sample response' } })
    requests[1]?.resolve({ rev: 1, pages: [sheet, { ...sheet, page: 2 }] })
    await expect.element(page.getByRole('img', { name: 'builder.printPageImage 1' })).toHaveAttribute('data-preview-width', '3')
    await page.getByRole('button', { name: 'builder.printNextPage' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('builder.printPageCount 2')
    requests[0]?.resolve({ rev: 0, pages: [sheet] })
    await expect.element(page.getByRole('img', { name: 'builder.printPageImage 2' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'builder.printNextPage' })).toBeDisabled()
  } finally { root.unmount(); host.remove() }
})
