import { extname } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import type { Browser } from 'playwright-core'
import { maxPdfBytes, RendererError } from './contracts.js'
import type { PdfRequest } from './contracts.js'

const origin = 'http://wrongform-renderer.invalid'
const contentPolicy = "default-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:"
const mimeTypes: Readonly<Record<string, string>> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}
const headers = { 'content-security-policy': contentPolicy, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
const defaultMetadataAt = '2000-01-01T00:00:00Z'

function loadPdf(bytes: Uint8Array, signal: AbortSignal) {
  if (bytes.length > maxPdfBytes) throw new RendererError(413, 'renderer.pdf_too_large')
  signal.throwIfAborted()
  return PDFDocument.load(bytes, { updateMetadata: false })
}

async function finishPdf(bytes: Uint8Array, date: Date, signal: AbortSignal, firstPage?: Uint8Array) {
  const ordinary = await loadPdf(bytes, signal)
  const document = firstPage ? await loadPdf(firstPage, signal) : ordinary
  if (firstPage && ordinary.getPageCount() > 1) {
    const later = await document.copyPages(ordinary, ordinary.getPageIndices().slice(1))
    for (const page of later) document.addPage(page)
  }
  signal.throwIfAborted()
  document.setCreationDate(date)
  document.setModificationDate(date)
  const output = await document.save({ updateFieldAppearances: false })
  if (output.length > maxPdfBytes) throw new RendererError(413, 'renderer.pdf_too_large')
  return output
}

export async function renderPdf(browser: Browser, input: PdfRequest, signal: AbortSignal) {
  signal.throwIfAborted()
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true, serviceWorkers: 'block', acceptDownloads: false })
  let closing: Promise<void> | undefined
  const close = () => closing ??= context.close().catch(error => {
    if (browser.isConnected()) throw error
  })
  const cancel = () => { void close().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    let servedHtml = false
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() !== 'GET' || url.origin !== origin || url.search) return route.abort()
      if (request.isNavigationRequest()) {
        if (url.pathname !== '/' || servedHtml) return route.abort()
        servedHtml = true
        return route.fulfill({ contentType: 'text/html; charset=utf-8', headers, body: input.html })
      }
      const path = url.pathname.slice(1)
      const contentType = mimeTypes[extname(path).toLowerCase()]
      if (contentType === undefined || !Object.hasOwn(input.assets, path)) return route.abort()
      return route.fulfill({ contentType, headers, body: Buffer.from(input.assets[path] ?? '', 'base64') })
    })
    const page = await context.newPage()
    await page.goto(origin, { waitUntil: 'load', timeout: input.timeoutMs })
    signal.throwIfAborted()
    const { top, right, bottom, left } = input.marginsMm
    const geometry = {
      format: input.paper, landscape: input.orientation === 'landscape', printBackground: true,
      margin: { top: `${top}mm`, right: `${right}mm`, bottom: `${bottom}mm`, left: `${left}mm` },
    }
    const header = input.headerHtml || '<span></span>'
    const footer = input.footerHtml || '<span></span>'
    const pdf = await page.pdf({
      ...geometry, displayHeaderFooter: Boolean(input.headerHtml || input.footerHtml),
      headerTemplate: header, footerTemplate: footer,
    })
    signal.throwIfAborted()
    const firstHeader = input.firstPageHeaderHtml
    const firstPage = firstHeader !== undefined && firstHeader !== (input.headerHtml ?? '') ? await page.pdf({
      ...geometry, displayHeaderFooter: Boolean(firstHeader || input.footerHtml), pageRanges: '1',
      headerTemplate: firstHeader || '<span></span>', footerTemplate: footer,
    }) : undefined
    return await finishPdf(pdf, new Date(input.metadataAt ?? defaultMetadataAt), signal, firstPage)
  } finally {
    signal.removeEventListener('abort', cancel)
    await close()
  }
}
