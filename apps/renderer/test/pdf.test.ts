import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createRendererApp } from '../src/app.js'
import { renderPdf } from '../src/chromium.js'

const token = 'synthetic-renderer-token-for-http-tests'
const options = {
  paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, timeoutMs: 30_000,
}
let browser: Browser
beforeAll(async () => { browser = await chromium.launch() })
afterAll(async () => { if (browser) await browser.close() })

function request(app: ReturnType<typeof createRendererApp>, data: object, bearer = token) {
  return app.fetch(new Request('http://renderer.test/pdf', {
    method: 'POST', headers: { authorization: 'Bearer ' + bearer, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  }))
}

test('prints with request assets and no outbound connections', async () => {
  let externalRequests = 0
  const destination = createServer((_, response) => {
    externalRequests++
    response.writeHead(200).end()
  }).listen(0, '127.0.0.1')
  await once(destination, 'listening')
  const address = destination.address()
  if (!address || typeof address === 'string') throw new Error('Expected the local test listener')
  const url = `http://127.0.0.1:${address.port}/picture.png`
  const app = createRendererApp({ token, render: (input, signal) => renderPdf(browser, input, signal), ready: () => browser.isConnected() })
  const accesses: { path: string; status: number }[] = []
  const originalContexts = browser.newContext.bind(browser)
  browser.newContext = async config => {
    expect(config?.javaScriptEnabled).toBe(false)
    expect(config?.offline).toBe(true)
    const context = await originalContexts(config)
    context.on('response', response => accesses.push({ path: new URL(response.url()).pathname, status: response.status() }))
    return context
  }
  try {
    expect((await app.request('/healthz')).status).toBe(200)
    expect((await request(app, {}, 'incorrect')).status).toBe(401)
    const response = await request(app, { ...options,
      html: '<!doctype html><link rel="stylesheet" href="/print.css"><h1>Hizmet belgesi</h1><img src="' + url + '">',
      assets: { 'print.css': Buffer.from('h1 { color: #224488 }').toString('base64') },
      headerHtml: '<div style="font-size:10px">Başlık <img src="' + url + '"></div>',
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
    expect(accesses).toContainEqual({ path: '/print.css', status: 200 })
    const subsequent = await request(app, { ...options, html: '<link rel="stylesheet" href="/print.css">', assets: {} })
    expect(subsequent.status).toBe(200)
    expect(accesses.filter(access => access.path === '/print.css')).toEqual([{ path: '/print.css', status: 200 }])
    expect(externalRequests).toBe(0)
    expect(browser.contexts()).toHaveLength(0)
  } finally {
    browser.newContext = originalContexts
    await new Promise<void>((resolve, reject) => destination.close(error => error ? reject(error) : resolve()))
  }
}, 15_000)

test('serves 50 requests with four isolated Chromium jobs in flight', async () => {
  let active = 0
  let peak = 0
  const app = createRendererApp({ token, ready: () => browser.isConnected(), async render(input, signal) {
    active++
    peak = Math.max(peak, active)
    try { return await renderPdf(browser, input, signal) } finally { active-- }
  } })
  const outcomes = await Promise.all(Array.from({ length: 50 }, (_, index) =>
    request(app, { ...options, html: '<h1>İş ' + index + '</h1>', assets: {} }),
  ))
  expect(outcomes.map(outcome => outcome.status)).toEqual(Array<number>(50).fill(200))
  expect(peak).toBe(4)
  expect(browser.contexts()).toHaveLength(0)
}, 40_000)

test('emits identical PDF bytes across Chromium contexts with a stable metadata date', async () => {
  const app = createRendererApp({ token, ready: () => browser.isConnected(), render: (input, signal) => renderPdf(browser, input, signal) })
  const html = '<!doctype html><meta charset="utf-8"><h1>Örnek başvuru belgesi</h1>'
  const input = { ...options, html, assets: {}, metadataAt: '2026-03-16T08:30:12.123Z' }
  const first = await request(app, input)
  await delay(1_100)
  const second = await request(app, input)
  expect(first.status).toBe(200)
  expect(second.status).toBe(200)
  const bytes = Buffer.from(await first.arrayBuffer())
  expect(Buffer.from(await second.arrayBuffer()).equals(bytes)).toBe(true)
  const document = await PDFDocument.load(bytes, { updateMetadata: false })
  expect(document.getCreationDate()?.toISOString()).toBe('2026-03-16T08:30:12.000Z')
  expect(document.getModificationDate()).toEqual(document.getCreationDate())
  expect((await request(app, { ...input, metadataAt: '2026-03-16' })).status).toBe(422)
}, 15_000)

test('rejects invalid input and closes an aborted render without blocking the next job', async () => {
  const app = createRendererApp({ token, ready: () => browser.isConnected(), concurrency: 1,
    render: (input, signal) => renderPdf(browser, input, signal),
  })
  expect((await request(app, { ...options, html: '<p>Örnek</p>', assets: { '../style.css': 'eA==' } })).status).toBe(422)
  const timedOut = await request(app, { ...options, html: '<p>Örnek</p>', assets: {}, timeoutMs: 1 })
  expect(timedOut.status).toBe(504)
  const next = await request(app, { ...options, html: '<p>Örnek</p>', assets: {} })
  expect(next.status).toBe(200)
  expect(Buffer.from(await next.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-')
  expect(browser.contexts()).toHaveLength(0)
}, 15_000)

test.runIf(process.env.WRONGFORM_PDF_POPPLER_TESTS === '1')('uses the special first page band and keeps physical counters and later pages', async () => {
  const app = createRendererApp({ token, ready: () => browser.isConnected(), render: (input, signal) => renderPdf(browser, input, signal) })
  const band = (label: string) => `<div style="font-size:10pt">${label} <span class="pageNumber"></span> / <span class="totalPages"></span></div>`
  const html = '<p>İlk içerik</p><p style="break-before:page">İkinci içerik</p><p style="break-before:page">Son içerik</p>'
  const input = {
    ...options, html: '<!doctype html><meta charset="utf-8">' + html, assets: {}, headerHtml: band('Olağan başlık'),
    firstPageHeaderHtml: band('Birinci başlık'), footerHtml: band('Sayfa'), metadataAt: '2026-03-16T08:30:12.123Z',
  }
  async function extract(data: object) {
    const response = await request(app, data)
    expect(response.status).toBe(200)
    const bytes = Buffer.from(await response.arrayBuffer())
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(pdf.getCreationDate()?.toISOString()).toBe('2026-03-16T08:30:12.000Z')
    const output = promisify(execFile)('pdftotext', ['-layout', '-', '-'], { timeout: 5000 })
    output.child.stdin?.on('error', () => {})
    output.child.stdin?.end(bytes)
    const pages = (await output).stdout.split('\f').filter(page => page.trim())
    expect(pages).toHaveLength(pdf.getPageCount())
    return pages
  }
  const pages = await extract(input)
  expect(pages).toHaveLength(3)
  expect(pages[0]).toContain('Birinci başlık 1 / 3')
  expect(pages[0]).toContain('İlk içerik')
  expect(pages[0]).not.toContain('Olağan başlık')
  expect(pages[1]).toContain('Olağan başlık 2 / 3')
  expect(pages[1]).toContain('İkinci içerik')
  expect(pages[2]).toContain('Olağan başlık 3 / 3')
  expect(pages[2]).toContain('Son içerik')
  for (const [index, page] of pages.entries()) expect(page).toContain(`Sayfa ${index + 1} / 3`)
  const [single] = await extract({ ...input, html: '<p>Tek içerik</p>', firstPageHeaderHtml: '' })
  expect(single).toContain('Tek içerik')
  expect(single).toContain('Sayfa 1 / 1')
  expect(single).not.toContain('başlık')
  expect((await request(app, { ...input, firstPageHeaderHtml: 'a'.repeat(250_001) })).status).toBe(422)
}, 15_000)
