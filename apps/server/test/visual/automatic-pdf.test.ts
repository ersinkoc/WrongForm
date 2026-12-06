import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { beforeAll, describe, expect, test } from 'vitest'
import { archiveAutomaticPdf } from '../../src/services/documents/pdfa.js'
import { buildPrintFixtures, printNames, referenceNames, verificationUrl } from './print-fixtures.js'
import { readVerificationQrRaster } from './qr-raster.js'

const run = promisify(execFile)
const baselines = fileURLToPath(new URL('./baselines/', import.meta.url))
const artifacts = fileURLToPath(new URL('../../../../test-results/pdf-visual/', import.meta.url))
const archiveProfile = new URL('../../../../assets/icc/sRGB.icc', import.meta.url)
const archiveValidator = 'verapdf/cli:v1.30.2@sha256:d5ee329657cf9bc4b2400392dd54c7d0a0ce9980ff6fa2da5590eebeec007cdb'
const archiveReport = v.object({ report: v.object({ jobs: v.array(v.object({
  itemDetails: v.object({ name: v.string() }),
  validationResult: v.array(v.object({ profileName: v.string(), compliant: v.boolean() })).length(1),
})) }) })
const results = v.array(v.strictObject({ pdf: v.string(), pages: v.array(v.strictObject({
  page: v.number(), widthPt: v.number(), heightPt: v.number(), png: v.string(),
  width: v.number(), height: v.number(), difference: v.number().nullable(),
})) }))

async function loadReferences(name: string) {
  const directory = join(baselines, name)
  const files = await readdir(directory).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  })
  const count = files.filter(file => /^[1-9]\d*\.png$/u.test(file)).length
  return Promise.all(Array.from({ length: count }, (_, index) => readFile(join(directory, `${index + 1}.png`), 'base64')))
}

describe.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('automatic PDF visual references', () => {
  let output: v.infer<typeof results>
  let fixtures: Awaited<ReturnType<typeof buildPrintFixtures>>
  let references: string[][]
  let artifactsDir: string

  beforeAll(async () => {
    fixtures = await buildPrintFixtures()
    references = await Promise.all(referenceNames.map(loadReferences))
    const renderer = run('docker', ['run', '--rm', '--init', '--pull', 'never', '--platform', 'linux/amd64', '--network', 'none',
      '--read-only', '--tmpfs', '/tmp:rw,size=256m,mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--memory', '1g', '--pids-limit', '256',
      '-i', 'wrongform-renderer:visual'], { maxBuffer: 16 * 1024 ** 2, timeout: 60_000 })
    renderer.child.stdin?.on('error', () => {})
    renderer.child.stdin?.end(JSON.stringify(printNames.map((name, index) => ({ request: fixtures[name], references: references[index] ?? [] }))))
    output = results.parse(JSON.parse((await renderer).stdout))
    await mkdir(artifacts, { recursive: true })
    artifactsDir = await mkdtemp(join(artifacts, 'run-'))
    for (const [index, document] of output.entries()) {
      const name = printNames[index] ?? expect.unreachable('Unexpected document returned by the renderer')
      const directory = join(artifactsDir, name)
      await mkdir(directory)
      await writeFile(join(directory, `${name}.pdf`), Buffer.from(document.pdf, 'base64'))
      await Promise.all(document.pages.map(page => writeFile(join(directory, `${page.page}.png`), Buffer.from(page.png, 'base64'))))
    }
  }, 90_000)

  test.each(referenceNames)('%s matches every A4 page', name => {
    const index = referenceNames.indexOf(name)
    const document = output[index] ?? expect.unreachable('The renderer did not return this PDF')
    const expected = references[index] ?? []
    expect(expected.length, `Missing PNG baselines. Generated files are in ${artifactsDir}`).toBeGreaterThan(0)
    expect(document.pages, `Page count changed. Generated files are in ${artifactsDir}`).toHaveLength(expected.length)
    for (const [offset, page] of document.pages.entries()) {
      expect(page.page).toBe(offset + 1)
      expect(page.widthPt).toBeCloseTo(595.92, 0)
      expect(page.heightPt).toBeCloseTo(842.88, 0)
      expect([page.width, page.height]).toEqual([994, 1405])
      expect(page.difference, `${name} page ${page.page} differs. Generated files are in ${artifactsDir}`).toBeLessThanOrEqual(0.001)
    }
  })

  test('archives all automatic fixtures as compliant PDF/A-2b files', async () => {
    const directory = join(artifactsDir, 'pdfa')
    await mkdir(directory)
    const profile = await readFile(archiveProfile)
    for (const [index, document] of output.entries()) {
      const name = printNames[index] ?? expect.unreachable('Missing rendered fixture name')
      const createdAt = new Date(fixtures[name].metadataAt ?? '2000-01-01T00:00:00Z')
      const archive = await archiveAutomaticPdf(Buffer.from(document.pdf, 'base64'), profile, { createdAt, signal: AbortSignal.timeout(10_000) })
      await writeFile(join(directory, `${name}.pdf`), archive)
    }
    const { stdout } = await run('docker', ['run', '--rm', '--platform', 'linux/amd64', '--network', 'none',
      '--read-only', '--tmpfs', '/tmp:rw,size=64m,mode=1777', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--memory', '768m', '--pids-limit', '128', '-v', `${directory}:/data:ro`, archiveValidator,
      '--flavour', '2b', '--format', 'json', '--loglevel', '0', '/data'], { timeout: 60_000 })
    await writeFile(join(directory, 'verapdf.json'), stdout)
    const { report } = archiveReport.parse(JSON.parse(stdout))
    expect(report.jobs.map(job => job.itemDetails.name).sort()).toEqual(printNames.map(name => `/data/${name}.pdf`).sort())
    for (const { itemDetails, validationResult } of report.jobs) {
      expect(validationResult, itemDetails.name).toEqual([{ profileName: 'PDF/A-2b validation profile', compliant: true }])
    }
  }, 70_000)

  test('prints original field labels, repeat rows and notices while omitting sensitive responses', () => {
    const example = fixtures['form-schema-example'].html
    for (const text of ['Evli', 'Örnek Eş', 'Birinci satır', '20 Şub 2012', 'İkinci satır', '11 Eyl 2016', 'aydınlatma metni']) {
      expect(example).toContain(text)
    }
    expect(example).not.toMatch(/2012-02-20|2016-09-11/u)
    const company = fixtures['company-application'].html
    for (const text of ['İş deneyimi', 'Örnek Atölye', 'Deneme Stüdyosu', 'Açık rıza seçimi']) expect(company).toContain(text)
    for (const text of ['Ad ve soyad', 'T.C. kimlik numarası', 'Gizli Örnek Aday', 'sentetik@example.invalid',
      '00000000000', 'Gizli Örnek Adres', 'gizli-ornek-cv.pdf']) expect(company).not.toContain(text)
  })

  test('prints repeated local hours, the localized amount and the published address format', () => {
    const name = 'localized-field-values'
    const html = fixtures[name].html
    expect(html).toContain('1 Kas 2026 01:30:07 GMT-4')
    expect(html).toContain('1 Kas 2026 01:30:07 GMT-5')
    expect(html).toContain('16 Mar 2026 22:15:12 UTC')
    expect(html).toContain('1.234,50\u00a0TRY')
    expect(html).toContain('Örnek Mahalle\nÖrnek Sokak 1\n34710 Kadıköy / İstanbul\nTürkiye')
    expect(html).toContain('data-checked="true" aria-label="Seçildi"></span><span>Hazır</span>')
    expect(html).toContain('data-checked="false" aria-label="Seçilmedi"></span><span>İnceleme gerekiyor</span>')
    expect(html).toContain('<dt>Hesaplanan toplam</dt><dd>1.234,125</dd>')
    expect(html).not.toMatch(/Gizli hesap|İç hesap sonucu|İç alan|Gizli alan değeri/u)
    expect(output[printNames.indexOf(name)]?.pages).toHaveLength(1)
  })

  test('prints header metadata and resolved page numbers on every physical page', async () => {
    const document = output[printNames.indexOf('page-bands')] ?? expect.unreachable('Missing page band PDF')
    expect(document.pages.length).toBeGreaterThan(1)
    const extraction = run('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint',
      'pdftotext', '-i', 'wrongform-renderer:visual', '-layout', '-', '-'], { timeout: 10_000 })
    extraction.child.stdin?.on('error', () => {})
    extraction.child.stdin?.end(Buffer.from(document.pdf, 'base64'))
    const pages = (await extraction).stdout.split('\f').filter(page => page.trim())
    expect(pages).toHaveLength(document.pages.length)
    for (const [index, page] of pages.entries()) {
      expect(page).toContain('Belge 42 · Çok sayfalı belge')
      expect(page).toContain(`Sayfa ${index + 1} / ${pages.length}`)
    }
  })

  test('repeats the default brand title and logo on every physical page', async () => {
    const index = printNames.indexOf('brand-header')
    const document = output[index] ?? expect.unreachable('Missing branded PDF')
    expect(document.pages.length).toBeGreaterThan(1)
    expect(fixtures['brand-header'].headerHtml).toContain('src="data:image/png;base64,')
    const extraction = run('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint',
      'pdftotext', '-i', 'wrongform-renderer:visual', '-layout', '-', '-'], { timeout: 10_000 })
    extraction.child.stdin?.on('error', () => {})
    extraction.child.stdin?.end(Buffer.from(document.pdf, 'base64'))
    const pages = (await extraction).stdout.split('\f').filter(page => page.trim())
    expect(pages).toHaveLength(document.pages.length)
    for (const page of pages) expect(page.trimStart().split('\n')[0]).toContain('Örnek başvuru belgesi')
    const images = run('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint',
      'pdfimages', '-i', 'wrongform-renderer:visual', '-list', '-'], { timeout: 10_000 })
    images.child.stdin?.on('error', () => {})
    images.child.stdin?.end(Buffer.from(document.pdf, 'base64'))
    expect((await images).stdout.match(/^\s*\d+\s+\d+\s+image\s+/gmu)).toHaveLength(document.pages.length)
  })

  test('decodes the verification URL printed in the right-hand QR footer', async () => {
    const document = output[printNames.indexOf('verification-qr')] ?? expect.unreachable('Missing QR PDF')
    const dpi = 300
    const raster = run('docker', ['run', '--rm', '--pull', 'never', '--network', 'none', '--entrypoint',
      'pdftoppm', '-i', 'wrongform-renderer:visual', '-singlefile', '-gray', '-r', String(dpi),
      '-x', '1900', '-y', '3000', '-W', '560', '-H', '490', '-'], { encoding: 'buffer', timeout: 10_000 })
    raster.child.stdin?.on('error', () => {})
    raster.child.stdin?.end(Buffer.from(document.pdf, 'base64'))
    const result = readVerificationQrRaster((await raster).stdout, dpi)
    expect(result.url).toBe(verificationUrl)
    expect(result.widthMm).toBeGreaterThanOrEqual(18)
    expect(result.heightMm).toBeGreaterThanOrEqual(18)
  })

  test('renders right-to-left bands with the physical page margins in the correct direction', () => {
    const name = 'rtl-page-bands'
    expect(fixtures[name].headerHtml).toContain('dir="rtl" lang="ar"')
    expect(fixtures[name].headerHtml).toContain('padding-inline-start:12mm;padding-inline-end:18mm')
    expect(fixtures[name].footerHtml).toContain('dir="rtl" lang="ar"')
    expect(output[printNames.indexOf(name)]?.pages).toHaveLength(1)
  })
})
