import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { v } from '@oxog/vld'
import { chromium } from 'playwright-core'
import { createRendererApp } from '../src/app.js'
import { renderPdf } from '../src/chromium.js'
import { pdfRequestSchema, rasterRequestSchema } from '../src/contracts.js'

const references = v.array(v.string())
const fixtures = v.array(v.union([
  v.strictObject({ request: pdfRequestSchema, references }),
  v.strictObject({ pdf: rasterRequestSchema.shape.pdf, references }),
])).min(1)
const rasterPages = v.object({ pages: v.array(v.strictObject({
  page: v.number(), widthPt: v.number(), heightPt: v.number(), png: v.string(),
})) })

async function comparePng({ png, reference }: { png: string; reference?: string }) {
  async function decode(base64: string) {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not decode the PDF page PNG')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  }

  const actual = await decode(png)
  const dimensions = { width: actual.width, height: actual.height }
  if (!reference) return { ...dimensions, difference: null }
  if (png === reference) return { ...dimensions, difference: 0 }
  const expected = await decode(reference)
  if (actual.width !== expected.width || actual.height !== expected.height) return { ...dimensions, difference: 1 }

  let different = 0
  for (let offset = 0; offset < actual.data.length; offset += 4) {
    const red = (actual.data[offset] ?? 0) - (expected.data[offset] ?? 0)
    const green = (actual.data[offset + 1] ?? 0) - (expected.data[offset + 1] ?? 0)
    const blue = (actual.data[offset + 2] ?? 0) - (expected.data[offset + 2] ?? 0)
    const y = 0.299 * red + 0.587 * green + 0.114 * blue
    const i = 0.596 * red - 0.274 * green - 0.322 * blue
    const q = 0.211 * red - 0.523 * green + 0.312 * blue
    if (0.5053 * y ** 2 + 0.299 * i ** 2 + 0.1957 * q ** 2 > 144) different++
  }
  return { ...dimensions, difference: different / (actual.width * actual.height) }
}

const input = fixtures.parse(JSON.parse(readFileSync(0, 'utf8')))
const browser = await chromium.launch()
try {
  const token = randomBytes(32).toString('base64url')
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const app = createRendererApp({ token, ready: () => browser.isConnected(), render: (job, signal) => renderPdf(browser, job, signal) })
  const context = await browser.newContext({ offline: true })
  const comparison = await context.newPage()
  async function post(path: string, body: object) {
    const response = await app.request(path, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`${path} returned ${response.status}: ${await response.text()}`)
    return response
  }

  const results = []
  for (const fixture of input) {
    const pdf = 'pdf' in fixture ? fixture.pdf : Buffer.from(await (await post('/pdf', fixture.request)).arrayBuffer()).toString('base64')
    const { pages } = rasterPages.parse(await (await post('/rasterize', { pdf, dpi: 120 })).json())
    const images = []
    for (const page of pages) {
      const reference = fixture.references[page.page - 1]
      images.push({ ...page, ...await comparison.evaluate(comparePng, { png: page.png, ...(reference && { reference }) }) })
    }
    results.push({ pdf, pages: images })
  }
  process.stdout.write(JSON.stringify(results))
} finally {
  await browser.close()
}
