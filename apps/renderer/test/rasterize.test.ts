import { chromium } from 'playwright-core'
import { expect, test } from 'vitest'
import { createRendererApp } from '../src/app.js'
import { renderPdf } from '../src/chromium.js'

const token = 'synthetic-renderer-token-for-raster-tests'
const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }

test('checks raster request credentials and validates the requested pages and DPI', async () => {
  const app = createRendererApp({ token, ready: () => true, render: () => Promise.reject(new Error('Unexpected render')) })
  const post = (body: object, initHeaders = headers) =>
    app.request('/rasterize', { method: 'POST', headers: initHeaders, body: JSON.stringify(body) })
  expect((await post({ pdf: 'eA==', dpi: 120 }, { ...headers, authorization: 'Bearer invalid' })).status).toBe(401)
  expect((await post({ pdf: 'eA==', dpi: 201 })).status).toBe(422)
  expect((await post({ pdf: 'eA==', dpi: 120, pages: [0] })).status).toBe(422)
  expect((await post({ pdf: 'eA==', dpi: 120, pages: [1, 1] })).status).toBe(422)
  for (const invalid of [{ maxDimension: 0 }, { maxDimension: 10_001 }, { maxSourcePages: 0 }]) {
    expect(await (await post({ pdf: 'eA==', dpi: 120, ...invalid })).json()).toEqual({ code: 'validation.failed' })
  }
})

test.runIf(process.env.WRONGFORM_PDF_POPPLER_TESTS === '1')('rasterizes PDF pages in order at the selected resolution', async () => {
  const browser = await chromium.launch()
  try {
    const app = createRendererApp({ token, ready: () => true, render: (input, signal) => renderPdf(browser, input, signal) })
    const response = await app.request('/pdf', { method: 'POST', headers, body: JSON.stringify({
      html: '<h1>Birinci sayfa</h1><h1 style="break-before:page">İkinci sayfa</h1>', assets: {},
      paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, timeoutMs: 8_000,
    }) })
    expect(response.status).toBe(200)
    const pdf = Buffer.from(await response.arrayBuffer()).toString('base64')
    const raster = (body: object) => app.request('/rasterize', { method: 'POST', headers, body: JSON.stringify(body) })
    const images = await raster({ pdf, dpi: 72, pages: [2, 1] })
    expect(images.status).toBe(200)
    const result = await images.json() as { pages: { page: number; widthPt: number; heightPt: number; png: string }[] }
    expect(result.pages.map(({ page }) => page)).toEqual([2, 1])
    for (const page of result.pages) {
      expect(page.widthPt).toBeCloseTo(595.92, 0)
      expect(page.heightPt).toBeCloseTo(842.88, 0)
      const png = Buffer.from(page.png, 'base64')
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(png.readUInt32BE(16)).toBe(Math.ceil(page.widthPt))
      expect(png.readUInt32BE(20)).toBe(Math.ceil(page.heightPt))
    }

    const doubled = await raster({ pdf, dpi: 144, pages: [1] })
    expect(doubled.status).toBe(200)
    const high = await doubled.json() as typeof result
    const png = Buffer.from(high.pages[0]?.png ?? '', 'base64')
    expect(png.readUInt32BE(16)).toBe(Math.ceil((high.pages[0]?.widthPt ?? 0) * 2))
    expect(high.pages).toHaveLength(1)
    const noUpscale = await raster({ pdf, dpi: 72, pages: [1], maxSourcePages: 20, maxDimension: 2000 })
    expect(noUpscale.status).toBe(200)
    expect(await noUpscale.json()).toEqual({ pages: result.pages.slice(1) })
    const tooMany = await raster({ pdf, dpi: 150, pages: [1], maxSourcePages: 1, maxDimension: 2000 })
    expect(tooMany.status).toBe(422)
    expect(await tooMany.json()).toEqual({ code: 'validation.pdf_pages' })
    const legal = await app.request('/pdf', { method: 'POST', headers, body: JSON.stringify({
      html: '<h1>Long format</h1>', assets: {}, paper: 'Legal', orientation: 'portrait',
      marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, timeoutMs: 8_000,
    }) })
    expect(legal.status).toBe(200)
    const scaled = await raster({ pdf: Buffer.from(await legal.arrayBuffer()).toString('base64'),
      dpi: 150, maxSourcePages: 20, maxDimension: 2000 })
    expect(scaled.status).toBe(200)
    const bounded = (await scaled.json() as typeof result).pages[0] ?? expect.unreachable()
    const boundedPng = Buffer.from(bounded.png, 'base64')
    expect(boundedPng.readUInt32BE(20)).toBe(2000)
    expect(boundedPng.readUInt32BE(16) / 2000).toBeCloseTo(bounded.widthPt / bounded.heightPt, 3)
    expect(bounded.heightPt).toBeCloseTo(1008, 0)
    expect((await raster({ pdf, dpi: 120, pages: [3] })).status).toBe(422)
    expect((await raster({ pdf: 'eA==', dpi: 120 })).status).toBe(422)
  } finally { await browser.close() }
}, 15_000)
