import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { maxRasterPages, maxRasterPdfBytes, RendererError } from './contracts.js'
import type { RasterRequest } from './contracts.js'

const exec = promisify(execFile)
const maxPixels = 100_000_000
const maxPngBytes = 32 * 1024 * 1024

interface PageSize {
  readonly page: number
  readonly widthPt: number
  readonly heightPt: number
}

async function poppler(executable: 'pdfinfo' | 'pdftoppm', args: string[], maxBuffer: number, signal: AbortSignal) {
  try {
    const { stdout } = await exec(executable, args, {
      signal, encoding: 'buffer', maxBuffer, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C' },
    })
    return stdout
  } catch (error) {
    signal.throwIfAborted()
    if (typeof error === 'object' && error && 'code' in error && error.code === 'ENOENT') {
      throw new RendererError(503, 'renderer.poppler_unavailable')
    }
    if (executable === 'pdftoppm' && typeof error === 'object' && error && 'code' in error && error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new RendererError(422, 'validation.pdf_size')
    }
    throw new RendererError(422, 'validation.pdf')
  }
}

function pageSizes(info: string, requested: RasterRequest['pages'], sourceLimit: number): readonly PageSize[] {
  const count = Number(/^Pages:\s+(\d+)$/mu.exec(info)?.[1])
  if (!Number.isInteger(count) || count < 1 || count > maxRasterPages || !/^Encrypted:[ \t]+no\b/mu.test(info)) {
    throw new RendererError(422, 'validation.pdf')
  }
  if (count > sourceLimit) throw new RendererError(422, 'validation.pdf_pages')
  const sizes = new Map(Array.from(info.matchAll(/^Page[ \t]+(\d+) size:[ \t]+([\d.]+) x ([\d.]+) pts\b/gmu), match =>
    [Number(match[1]), { widthPt: Number(match[2]), heightPt: Number(match[3]) }] as const))
  const rotations = new Map(Array.from(info.matchAll(/^Page[ \t]+(\d+) rot:[ \t]+(\d+)$/gmu), match =>
    [Number(match[1]), Number(match[2])] as const))
  const pages = requested ?? Array.from({ length: count }, (_, index) => index + 1)
  return pages.map(page => {
    const size = sizes.get(page)
    if (page > count || !size || !Number.isFinite(size.widthPt) || !Number.isFinite(size.heightPt)
      || size.widthPt <= 0 || size.heightPt <= 0) throw new RendererError(422, 'validation.pdf_page')
    const rotation = rotations.get(page) ?? 0
    return rotation % 180 === 0 ? { page, ...size } : { page, widthPt: size.heightPt, heightPt: size.widthPt }
  })
}

export async function rasterizePdf(input: RasterRequest, signal: AbortSignal) {
  const pdf = Buffer.from(input.pdf, 'base64')
  if (pdf.length > maxRasterPdfBytes || pdf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new RendererError(422, 'validation.pdf')
  }
  signal.throwIfAborted()
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-raster-'))
  const source = join(directory, 'input.pdf')
  try {
    await writeFile(source, pdf, { mode: 0o600, signal })
    const info = await poppler('pdfinfo', ['-f', '1', '-l', String(maxRasterPages), source], 64 * 1024, signal)
    const pages = pageSizes(info.toString('utf8'), input.pages, input.maxSourcePages ?? maxRasterPages)
    const scale = input.dpi / 72
    const cap = input.maxDimension
    const pageScale = ({ widthPt, heightPt }: PageSize) => cap === undefined ? scale : Math.min(scale, cap / Math.max(widthPt, heightPt))
    const pixels = pages.reduce((sum, page) => {
      const ratio = pageScale(page)
      return sum + Math.ceil(page.widthPt * ratio) * Math.ceil(page.heightPt * ratio)
    }, 0)
    if (pixels > maxPixels) throw new RendererError(422, 'validation.pdf_pixels')

    const images: (PageSize & { png: string })[] = []
    let remaining = maxPngBytes
    for (const page of pages) {
      signal.throwIfAborted()
      if (remaining === 0) throw new RendererError(422, 'validation.pdf_size')
      const number = String(page.page)
      const resize = cap !== undefined && pageScale(page) < scale ? ['-scale-to', String(cap)] : []
      const png = await poppler('pdftoppm', ['-f', number, '-l', number, '-singlefile', '-cropbox', '-png',
        '-r', String(input.dpi), ...resize, source], remaining, signal)
      if (cap !== undefined && (png.length < 24 || Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) > cap)) {
        throw new RendererError(422, 'validation.pdf_pixels')
      }
      remaining -= png.length
      images.push({ ...page, png: png.toString('base64') })
    }
    return { pages: images }
  } finally { await rm(directory, { force: true, recursive: true }) }
}
