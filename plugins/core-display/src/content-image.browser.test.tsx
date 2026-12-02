import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ContentImage } from './content-image.js'
import type { ComponentProps } from 'react'

test('displays authorized local image pixels at their aspect ratio with translated alternative text', async () => {
  const source = document.createElement('canvas')
  source.width = 120
  source.height = 60
  const context = source.getContext('2d')
  if (!context) expect.unreachable('Expected a 2D context')
  context.fillStyle = '#0066ff'
  context.fillRect(0, 0, 120, 60)
  const blob = await new Promise<Blob | null>(resolve => source.toBlob(resolve))
  if (!blob) expect.unreachable('Expected an encoded image')
  const localAsset = vi.fn((id: string) => id === 'fil_test' ? blob : undefined)
  const properties: ComponentProps<typeof ContentImage> = {
    node: { id: 'nd_01', kind: 'display', type: 'core-display/image', typeVersion: 1, props: {}, layout: { span: 12 } },
    props: { fileId: 'fil_test', alt: { en: 'Layout guide', tr: 'Yerleşim kılavuzu' }, align: 'end' },
    locale: 'tr', defaultLocale: 'en', mode: 'fill', interpolate: () => '', t: key => key, localAsset,
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    root.render(<ContentImage {...properties} />)
    const image = page.getByRole('img', { name: 'Yerleşim kılavuzu' })
    await expect.element(image).toHaveAttribute('data-preview-width', '120')
    expect(host.querySelector('[data-image-align]')?.getAttribute('data-image-align')).toBe('end')
    const canvas = host.querySelector('canvas')
    expect([canvas?.width, canvas?.height]).toEqual([120, 60])
    expect(Array.from(canvas?.getContext('2d')?.getImageData(20, 20, 1, 1).data ?? [])).toEqual([0, 102, 255, 255])
    expect(localAsset).toHaveBeenCalledWith('fil_test')

    root.render(<ContentImage {...properties} props={{ ...properties.props, alt: { tr: '' } }} />)
    await expect.element(image).not.toBeInTheDocument()
    expect(host.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true')

    root.render(<ContentImage {...properties} props={{ ...properties.props, fileId: 'fil_other' }} mode="readonly" />)
    await expect.element(page.getByText('Yerleşim kılavuzu', { exact: true })).toBeVisible()
    expect(host.querySelector('canvas, img')).toBeNull()
  } finally {
    root.unmount()
    host.remove()
  }
})
