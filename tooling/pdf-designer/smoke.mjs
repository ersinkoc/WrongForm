import { mkdir } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { chromium, expect } from '@playwright/test'

const formUrl = process.env.WRONGFORM_DESIGNER_FORM_URL
const storageState = process.env.WRONGFORM_DESIGNER_AUTH_STATE
if (!formUrl || !storageState) throw new Error('Set WRONGFORM_DESIGNER_FORM_URL and WRONGFORM_DESIGNER_AUTH_STATE for the signed-in test form')

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 980 }, locale: 'tr-TR' })
  await context.addInitScript(() => globalThis.localStorage.setItem('wrongform.language', 'tr'))
  const page = await context.newPage()
  const failures = []
  page.on('pageerror', failure => failures.push(failure.message))
  await page.goto(formUrl)
  const design = page.getByRole('link', { name: 'PDF tasarımcısı', exact: true })
  await expect(design).toBeVisible({ timeout: 15_000 })
  let actions = 0
  const started = performance.now()
  async function click(locator) { await locator.click(); actions++ }
  async function fill(locator, value) { await locator.fill(value); actions++ }
  async function add(type) {
    await click(page.getByRole('combobox', { name: 'Blok türü', exact: true }))
    await click(page.getByRole('option', { name: type, exact: true }))
    await click(page.getByRole('button', { name: 'Blok ekle', exact: true }))
  }
  const content = page.getByRole('textbox', { name: 'İçerik', exact: true })

  await click(design)
  await click(page.getByRole('button', { name: 'Yeni şablon', exact: true }))
  await expect(page.getByRole('heading', { name: 'Bloklar', exact: true })).toBeInViewport()
  await expect(page.getByText('A4 · Dikey', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Kenar boşlukları (mm)')).toBeHidden()
  const name = 'Başvuru belgesi tarayıcı provası'
  await fill(page.getByRole('textbox', { name: 'Şablon adı', exact: true }), name)
  const remove = page.getByRole('button', { name: 'Kaldır', exact: true })
  await click(remove)
  await click(remove)
  await click(page.getByRole('tab', { name: 'Üstbilgi', exact: true }))
  await add('Metin')
  await fill(content, 'YILDIZ ATÖLYESİ  ·  BAŞVURU MERKEZİ')
  await click(page.getByRole('switch', { name: 'Kalın', exact: true }))
  await add('Ayırıcı')
  await click(page.getByRole('tab', { name: 'Gövde', exact: true }))
  await add('Başlık')
  await fill(content, 'Başvuru belgesi')
  await add('Alan')
  await expect(page.getByRole('combobox', { name: 'Form alanı', exact: true })).toBeVisible()
  const rendered = page.waitForResponse(response => {
    if (!response.ok() || !response.url().endsWith('/draft/print-preview')) return false
    const input = response.request().postDataJSON()
    return input.definition?.body.some(block => block.type === 'qr')
  }, { timeout: 25_000 })
  await add('QR kodu')
  const publication = page.waitForResponse(response => response.status() === 201 && response.url().endsWith('/document-templates'))
  await click(page.getByRole('button', { name: 'Şablonu yayımla', exact: true }))
  const saved = await (await publication).json()
  expect(saved).toMatchObject({ name, version: 1, definition: { paper: 'A4', orientation: 'portrait', header: [
    { type: 'text', content: { tr: 'YILDIZ ATÖLYESİ  ·  BAŞVURU MERKEZİ' }, style: { bold: true } }, { type: 'divider' },
  ], body: [{ type: 'heading', content: { tr: 'Başvuru belgesi' } }, { type: 'field' }, { type: 'qr', content: 'verify' }] } })
  const { pages } = await (await rendered).json()
  expect(pages).toHaveLength(1)
  expect(Math.abs(pages[0].widthPt - 595.28)).toBeLessThan(1.5)
  expect(Math.abs(pages[0].heightPt - 841.89)).toBeLessThan(1.5)
  await expect(page.getByRole('img', { name: 'Sayfa 1' })).toHaveAttribute('data-preview-width', /^[1-9]\d+$/, { timeout: 10_000 })
  await expect(page.getByText('Sürüm yayımlandı · v1')).toBeVisible()
  expect(failures).toEqual([])
  const durationMs = Math.round(performance.now() - started)
  expect(durationMs).toBeLessThan(600_000)
  const artifacts = 'test-results/pdf-designer'
  await mkdir(artifacts, { recursive: true })
  await page.screenshot({ path: `${artifacts}/letterhead.png`, fullPage: true })
  process.stdout.write(JSON.stringify({ actions, durationMs, pages: pages.length, template: saved.id, version: saved.version }) + '\n')
} finally {
  await browser.close()
}
