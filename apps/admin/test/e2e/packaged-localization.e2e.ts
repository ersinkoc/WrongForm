import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { v } from '@oxog/vld'
import type { FormSchema } from '@wrongform/sdk'
import { companyApplication } from './company-form.fixture.ts'
import type { withCompanyInstallation } from './company-installation.e2e.ts'

type Installation = Parameters<Parameters<typeof withCompanyInstallation>[0]>[0]
const languageNames = { ar: 'العربية', he: 'עברית' }
const labels = [{ en: 'First name', ar: 'اسم', he: 'שם' }, { en: 'Department', ar: 'قسم', he: 'מחלקה' }] as const
const confirmation = { en: 'Response received', ar: 'تم استلام الرد', he: 'התשובה התקבלה' }
const receipt = v.object({ submissionId: v.string().startsWith('sub_') })
const schema = {
  schemaVersion: 1,
  settings: { defaultLocale: 'en', locales: ['en', 'ar', 'he'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 7 }, limits: companyApplication.settings.limits,
    antiAbuse: companyApplication.settings.antiAbuse, analytics: { enabled: false },
    statuses: [{ key: 'new', label: { en: 'New', ar: 'جديد', he: 'חדש' }, color: 'blue', final: false }] },
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }],
  nodes: Object.fromEntries(labels.map((label, index) => {
    const id = `nd_0${index + 1}` as const
    return [id, { id, key: `answer_${index + 1}`, kind: 'field', type: 'core-fields/text', typeVersion: 1,
      label, props: {}, layout: { span: 6 }, logic: { required: true } } as const]
  })),
  variables: [], print: companyApplication.print, plugins: {},
  submit: { confirmation: { kind: 'message', title: confirmation, body: { en: '', ar: '', he: '' }, showPdfDownload: false, showEditLink: false } },
} satisfies FormSchema

async function downloadPdf(fixture: Installation, submissionId: string) {
  const signal = AbortSignal.timeout(12_000)
  const { id } = await fixture.client.generateResponseDocument(submissionId, randomUUID(), signal)
  for (;;) {
    const { status } = await fixture.client.responseDocumentJob(id, signal)
    if (status === 'ready') break
    if (status === 'failed') throw new Error('The localization PDF job failed')
    await pause(100, undefined, { signal })
  }
  const response = await fixture.client.downloadResponseDocument(id, signal)
  expect(response.headers.get('content-type')).toBe('application/pdf')
  return Buffer.from(await response.arrayBuffer())
}

function pdfWords(bbox: string) {
  return Array.from(bbox.normalize('NFKC').replace(/\p{Cf}/gu, '').matchAll(/<word xMin="([\d.]+)"[^>]*>([^<]*)<\/word>/gu),
    match => ({ x: Number(match[1]), text: match[2] }))
}

function horizontalPosition(words: ReturnType<typeof pdfWords>, value: string) {
  const matches = words.filter(word => word.text === value)
  expect(matches, `Expected one PDF word for ${value}`).toHaveLength(1)
  const [word] = matches
  if (!word) throw new Error('Expected a PDF word position')
  return word.x
}

export async function checkPackagedLocalization(fixture: Installation) {
  const browser = await chromium.launch()
  try {
    const admin = await browser.newContext({ locale: 'en-US' })
    try {
      await admin.addCookies([...fixture.browserCookies])
      const page = await admin.newPage()
      await page.goto(new URL('/admin/forms', fixture.origin).href)
      await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible()
      await page.getByRole('banner').getByRole('button', { name: /@/ }).click()
      await page.getByRole('combobox', { name: 'Language', exact: true }).click()
      await page.getByRole('option', { name: 'Türkçe', exact: true }).click()
      await expect(page.getByRole('heading', { name: 'Formlar', exact: true })).toBeVisible()
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('lang', 'tr')
      await expect(page.getByRole('heading', { name: 'Formlar', exact: true })).toBeVisible()
      await page.getByRole('banner').getByRole('button', { name: /@/ }).click()
      await page.getByRole('combobox', { name: 'Dil', exact: true }).click()
      await page.getByRole('option', { name: 'English', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible()
    } finally { await admin.close() }

    const form = await fixture.client.createImportedForm({ title: 'Localization fixture', workspaceId: fixture.workspaceId, schema }, randomUUID())
    await fixture.request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined, {
      headers: { 'Idempotency-Key': randomUUID() },
    })
    const url = new URL(`/f/${fixture.tenant}/${form.slug}?lang=en`, fixture.origin).href
    const viewport = { width: 390, height: 844 }
    const forms = []
    for (const locale of ['ar', 'he'] as const) {
      const values = [`FIRST-${locale.toUpperCase()}`, `SECOND-${locale.toUpperCase()}`] as const
      const inputs = [[labels[0], values[0]], [labels[1], values[1]]] as const
      const context = await browser.newContext({ viewport, locale: 'en-US' })
      let submissionId: string
      try {
        const page = await context.newPage()
        await page.goto(url)
        await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
        for (const [label, value] of inputs) await page.getByRole('textbox', { name: label.en }).fill(value)
        await page.getByRole('combobox', { name: 'Form language' }).click()
        await page.getByRole('option', { name: languageNames[locale], exact: true }).click()
        await expect(page.locator('html')).toHaveAttribute('lang', locale)
        await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
        for (const [label, value] of inputs) {
          await expect(page.getByRole('textbox', { name: label[locale] })).toHaveValue(value)
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
        const request = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
        await page.getByRole('button', { name: 'Send response', exact: true }).click()
        const submitted = await request
        expect(submitted.status()).toBe(200)
        submissionId = receipt.parse(await submitted.json()).submissionId
        await expect(page.getByRole('heading', { name: confirmation[locale], exact: true })).toBeVisible()
      } finally { await context.close() }

      const pdf = await downloadPdf(fixture, submissionId)
      expect(fixture.inspectPdf(pdf)).toMatch(/^Pages:\s+1$/mu)
      const words = pdfWords(fixture.inspectPdfWords(pdf))
      for (const label of labels) {
        // Poppler may emit RTL words in visual order when extracting coordinates.
        const visual = [...label[locale]].reverse().join('')
        expect(words.some(word => word.text === label[locale] || word.text === visual), label[locale]).toBe(true)
      }
      const firstX = horizontalPosition(words, values[0])
      const secondX = horizontalPosition(words, values[1])
      expect(firstX).toBeGreaterThan(secondX)
      forms.push({ locale, direction: 'rtl', pdfPages: 1, firstX, secondX })
    }
    return { browser: browser.version(), admin: { locales: ['en', 'tr'], persistsAfterReload: true }, viewport, forms }
  } finally { await browser.close() }
}
