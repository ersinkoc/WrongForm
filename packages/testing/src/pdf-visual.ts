import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import type { PdfRenderInput } from '@wrongform/plugin-sdk'

const run = promisify(execFile)
const image = 'wrongform-renderer:visual'
const containerArgs = ['run', '--rm', '--pull', 'never', '--network', 'none']
const resultSchema = v.array(v.strictObject({
  pdf: v.string(),
  pages: v.array(v.strictObject({
    page: v.number(), widthPt: v.number(), heightPt: v.number(), png: v.string(),
    width: v.number(), height: v.number(), difference: v.number().nullable(),
  })),
}))

interface VisualOutput {
  readonly references: readonly URL[]
  readonly artifact: URL
}

type VisualSource = { readonly pdf: string } | { readonly request: Omit<PdfRenderInput, 'assets'> & {
  readonly assets: Readonly<Record<string, string>>; readonly timeoutMs: number
} }

async function compareVisualPages(source: VisualSource, options: VisualOutput) {
  const references = await Promise.all(options.references.map(file => readFile(file, 'base64')))
  const chromium = run('docker', [...containerArgs, '--init', '--platform', 'linux/amd64', '--read-only',
    '--tmpfs', '/tmp:rw,size=256m,mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '1g', '--pids-limit', '256', '-i', image], { maxBuffer: 8 * 1024 ** 2, timeout: 35_000 })
  chromium.child.stdin?.on('error', () => {})
  chromium.child.stdin?.end(JSON.stringify([{ ...source, references }]))
  const [document] = resultSchema.parse(JSON.parse((await chromium).stdout))
  if (!document) throw new Error('Missing PDF visual output')

  const directory = fileURLToPath(new URL('.', options.artifact))
  const pdf = Buffer.from(document.pdf, 'base64')
  await mkdir(directory, { recursive: true })
  await writeFile(options.artifact, pdf)
  await Promise.all(document.pages.map(page => writeFile(join(directory, `${page.page}.png`), Buffer.from(page.png, 'base64'))))

  return { pages: document.pages, pdf }
}

export function comparePdfVisual(pdf: Uint8Array, output: VisualOutput) {
  return compareVisualPages({ pdf: Buffer.from(pdf).toString('base64') }, output)
}

export async function renderPdfVisual(input: PdfRenderInput, output: VisualOutput) {
  const assets = Object.fromEntries(Object.entries(input.assets).map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')]))
  const { pages, pdf } = await compareVisualPages({ request: { ...input, assets, timeoutMs: 15_000 } }, output)
  return { pages, textPages: await extractPdfVisualText(pdf) }
}

export async function extractPdfVisualText(pdf: Uint8Array) {
  const extract = run('docker', [...containerArgs, '--entrypoint', 'pdftotext', '-i', image, '-layout', '-', '-'], { timeout: 10_000 })
  extract.child.stdin?.on('error', () => {})
  extract.child.stdin?.end(pdf)
  return (await extract).stdout.split('\f').filter(page => page.trim())
}

export async function loadNotoVisualFont(family: 'sans' | 'serif' | 'mono') {
  const fonts = { sans: 'NotoSans-Regular.ttf', serif: 'NotoSerif-Regular.ttf', mono: 'NotoSansMono-Regular.ttf' }
  const output = await run('docker', [...containerArgs, '--entrypoint', 'cat', image, `/usr/share/fonts/truetype/noto/${fonts[family]}`],
    { encoding: 'buffer', maxBuffer: 2 * 1024 ** 2, timeout: 10_000 })
  return output.stdout
}

export async function rasterizeGrayscalePdfVisual(pdf: Uint8Array, options: { readonly dpi: number; readonly artifact: URL }) {
  const raster = run('docker', [...containerArgs, '--platform', 'linux/amd64', '--read-only', '--entrypoint', 'pdftoppm', '-i', image,
    '-f', '1', '-l', '1', '-singlefile', '-gray', '-r', String(options.dpi), '-'],
  { encoding: 'buffer', maxBuffer: 8 * 1024 ** 2, timeout: 15_000 })
  raster.child.stdin?.on('error', () => {})
  raster.child.stdin?.end(pdf)
  const { stdout } = await raster
  const header = /^P5\n(\d+) (\d+)\n255\n/u.exec(stdout.subarray(0, 100).toString('ascii'))
  if (!header) throw new Error('The raster did not contain a grayscale page')
  const width = Number(header[1])
  const height = Number(header[2])
  const pixels = stdout.subarray(header[0].length)
  if (width <= 0 || height <= 0 || pixels.length !== width * height) throw new Error('The grayscale page dimensions do not match its pixels')
  await mkdir(new URL('.', options.artifact), { recursive: true })
  await writeFile(options.artifact, pdf)
  return { width, height, pixels }
}
