import { createWriteStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { mergePdfDocuments } from './bulk-pdf.js'

async function document(sizes: readonly (readonly [number, number])[], contentSize = 0) {
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  for (const [width, height] of sizes) {
    const page = pdf.addPage([width, height])
    page.drawText(`${width} by ${height}`, { font, x: 30, y: 30 })
    if (width > height) page.setRotation(degrees(90))
    if (contentSize) page.node.addContentStream(pdf.context.register(pdf.context.stream(Buffer.alloc(contentSize, 0x20))))
  }
  return pdf.save()
}

async function* from(values: readonly Uint8Array[]) { yield* values }

test('copies the pages and resources in document order without retaining the source page trees', async () => {
  const first = await document([[595, 842], [480, 320]])
  const second = await document([[280, 390]])
  const chunks = []
  for await (const bytes of mergePdfDocuments(from([first, second]), new AbortController().signal)) chunks.push(bytes)
  const merged = await PDFDocument.load(Buffer.concat(chunks))
  expect(merged.getPages().map(page => [page.getWidth(), page.getHeight(), page.getRotation().angle])).toEqual([
    [595, 842, 0], [480, 320, 90], [280, 390, 0],
  ])
  expect(merged.getPages().every(page => page.node.Resources() !== undefined && page.node.Contents() !== undefined)).toBe(true)
})

test('stops an aborted merge and rejects a missing source PDF', async () => {
  const source = await document([[280, 390]])
  const controller = new AbortController()
  const merged = mergePdfDocuments(from([source]), controller.signal)
  expect((await merged.next()).done).toBe(false)
  controller.abort()
  await expect(merged.next()).rejects.toMatchObject({ name: 'AbortError' })
  const invalid = mergePdfDocuments(from([]), new AbortController().signal)
  await invalid.next()
  await expect(invalid.next()).rejects.toMatchObject({ code: 'validation.document_bulk' })
})

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('streams 1,000 PDFs without accumulating their content in memory', { timeout: 60_000 }, async () => {
  const source = await document([[595, 842]], 256 * 1024)
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-merge-proof-'))
  const file = join(directory, 'merged.pdf')
  const baseline = process.memoryUsage()
  let peakBuffers = 0
  let peakHeap = 0
  function sample() {
    const memory = process.memoryUsage()
    peakBuffers = Math.max(peakBuffers, memory.arrayBuffers - baseline.arrayBuffers)
    peakHeap = Math.max(peakHeap, memory.heapUsed - baseline.heapUsed)
  }
  async function* inputs() {
    for (let index = 0; index < 1_000; index++) {
      if (index % 100 === 0) sample()
      yield source
    }
  }
  try {
    const signal = new AbortController().signal
    await pipeline(Readable.from(mergePdfDocuments(inputs(), signal), { objectMode: false }), createWriteStream(file, { mode: 0o600 }))
    sample()
    const pdfinfo = await promisify(execFile)('pdfinfo', [file])
    expect(pdfinfo.stdout).toMatch(/^Pages:\s+1000$/mu)
    const text = await promisify(execFile)('pdftotext', ['-f', '1000', '-l', '1000', file, '-'])
    expect(text.stdout).toContain('595 by 842')
    expect(peakBuffers).toBeLessThan(96 * 1024 * 1024)
    expect(peakHeap).toBeLessThan(64 * 1024 * 1024)
    process.stdout.write(JSON.stringify({ documents: 1_000, bytes: (await stat(file)).size, peakBuffers, peakHeap }) + '\n')
  } finally { await rm(directory, { force: true, recursive: true }) }
})
