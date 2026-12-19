import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const { close, launch, renderPdf, rasterizePdf, serve } = vi.hoisted(() => ({
  close: vi.fn(),
  launch: vi.fn(),
  renderPdf: vi.fn(),
  rasterizePdf: vi.fn(),
  serve: vi.fn(),
}))
vi.mock('playwright-core', () => ({ chromium: { launch } }))
vi.mock('../src/chromium.js', () => ({ renderPdf }))
vi.mock('../src/rasterize.js', () => ({ rasterizePdf }))
vi.mock('@hono/node-server', () => ({ serve }))

const pdf = Buffer.from('%PDF-1.7')
const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
let exitCode: typeof process.exitCode

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  exitCode = process.exitCode
  vi.stubEnv('WRONGFORM_RENDERER_TOKEN_FILE', undefined)
  vi.stubEnv('WRONGFORM_RENDERER_TOKEN', 'synthetic-renderer-startup-token')
  vi.stubEnv('WRONGFORM_RENDERER_TLS_CERT_FILE', undefined)
  vi.stubEnv('WRONGFORM_RENDERER_TLS_KEY_FILE', undefined)
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  close.mockResolvedValue(undefined)
  launch.mockResolvedValue({ close })
  renderPdf.mockResolvedValue(pdf)
  rasterizePdf.mockResolvedValue({ pages: [{ page: 1, png }] })
  serve.mockImplementation(() => { throw new Error('test listener') })
})

afterEach(() => {
  process.exitCode = exitCode
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test.each([
  ['Chromium PDF self-check', renderPdf],
  ['Poppler raster self-check', rasterizePdf],
])('keeps the listener closed after a failed %s', async (stage, operation) => {
  operation.mockRejectedValue(new Error('sensitive renderer details'))
  await import('../src/main.js')
  expect(serve).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  expect(process.exitCode).toBe(1)
  expect(process.stderr.write).toHaveBeenCalledExactlyOnceWith(`PDF renderer could not complete ${stage}.\n`)
})

test('requires a single PNG before listening', async () => {
  rasterizePdf.mockResolvedValue({ pages: [{ page: 1, png: 'bm90IGEgcG5n' }] })
  await import('../src/main.js')
  expect(serve).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  expect(process.stderr.write).toHaveBeenCalledExactlyOnceWith('PDF renderer could not complete Poppler raster self-check.\n')
})

test.each([
  ['Browser logs:\n[err] No usable sandbox! sensitive startup details', 'PDF renderer could not start because Chromium found no usable sandbox.\n'],
  ['Chromium executable not found at a private path', 'PDF renderer could not complete Chromium sandbox startup.\n'],
])('logs a fixed launch diagnostic without opening the listener', async (message, diagnostic) => {
  launch.mockRejectedValue(new Error(message))
  await import('../src/main.js')
  expect(launch).toHaveBeenCalledWith(expect.objectContaining({ chromiumSandbox: true }))
  expect(serve).not.toHaveBeenCalled()
  expect(process.exitCode).toBe(1)
  expect(process.stderr.write).toHaveBeenCalledExactlyOnceWith(diagnostic)
})

test('opens the listener after the sandboxed PDF and raster checks', async () => {
  await import('../src/main.js')
  expect(launch).toHaveBeenCalledWith(expect.objectContaining({ chromiumSandbox: true }))
  expect(renderPdf).toHaveBeenCalledBefore(rasterizePdf)
  expect(rasterizePdf).toHaveBeenCalledBefore(serve)
  expect(rasterizePdf).toHaveBeenCalledWith({
    pdf: pdf.toString('base64'), pages: [1], dpi: 72, maxDimension: 64, maxSourcePages: 1,
  }, expect.any(AbortSignal))
})
