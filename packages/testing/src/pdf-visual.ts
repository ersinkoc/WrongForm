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

export async function renderPdfVisual(input: PdfRenderInput, options: {
  readonly references: readonly URL[]
  readonly artifact: URL
}) {
  const references = await Promise.all(options.references.map(file => readFile(file, 'base64')))
  const assets = Object.fromEntries(Object.entries(input.assets).map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')]))
  const chromium = run('docker', [...containerArgs, '--init', '--platform', 'linux/amd64', '--read-only',
    '--tmpfs', '/tmp:rw,size=256m,mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '1g', '--pids-limit', '256', '-i', image], { maxBuffer: 8 * 1024 ** 2, timeout: 35_000 })
  chromium.child.stdin?.on('error', () => {})
  chromium.child.stdin?.end(JSON.stringify([{ request: { ...input, assets, timeoutMs: 15_000 }, references }]))
  const [document] = resultSchema.parse(JSON.parse((await chromium).stdout))
  if (!document) throw new Error('Missing PDF visual output')

  const directory = fileURLToPath(new URL('.', options.artifact))
  const pdf = Buffer.from(document.pdf, 'base64')
  await mkdir(directory, { recursive: true })
  await writeFile(options.artifact, pdf)
  await Promise.all(document.pages.map(page => writeFile(join(directory, `${page.page}.png`), Buffer.from(page.png, 'base64'))))

  const extract = run('docker', [...containerArgs, '--entrypoint', 'pdftotext', '-i', image, '-layout', '-', '-'], { timeout: 10_000 })
  extract.child.stdin?.on('error', () => {})
  extract.child.stdin?.end(pdf)
  const textPages = (await extract).stdout.split('\f').filter(page => page.trim())
  return { pages: document.pages, textPages }
}
