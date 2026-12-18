import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { chromium, expect } from '@playwright/test'
import type { Browser, BrowserContextOptions, Page } from '@playwright/test'

const messages = v.object({ messages: v.array(v.object({ ID: v.string(), Subject: v.string(),
  To: v.array(v.object({ Address: v.string() })) })) })
const mail = v.object({ Text: v.string() })
const receipt = v.object({ submissionId: v.string().startsWith('sub_'), number: v.number().int().positive() })
const identity = '12345098710'
const street = 'Örnek Sokak 12'
const fileName = 'ornek-cv.pdf'
const verificationTimeoutMs = 20_000

interface Applicant {
  readonly name: string
  readonly email: string
}

function applicant(label: string): Applicant {
  const marker = randomUUID().slice(0, 8)
  return { name: `${label} ${marker}`, email: `company-application-${marker}@example.test` }
}

export async function receiveMessage(mailpit: URL, recipient: string, subject: string) {
  const search = new URL('/api/v1/search', mailpit)
  search.searchParams.set('query', 'to:' + recipient)
  for (let attempt = 0; attempt < 75; attempt++) {
    const response = await fetch(search)
    expect(response.ok).toBe(true)
    const listed = messages.parse(await response.json()).messages
    const match = listed.find(entry => entry.Subject === subject && entry.To.some(address => address.Address === recipient))
    if (match) {
      const delivery = await fetch(new URL('/api/v1/message/' + encodeURIComponent(match.ID), mailpit))
      expect(delivery.ok).toBe(true)
      return mail.parse(await delivery.json()).Text
    }
    await pause(400)
  }
  throw new Error('Mailpit did not receive ' + subject)
}

function next(page: Page) {
  return page.getByRole('button', { name: 'İleri', exact: true }).click()
}

async function fillContact(page: Page, form: URL, mailpit: URL, person: Applicant, experienced: boolean) {
  expect((await page.goto(form.href))?.status()).toBe(200)
  await page.getByRole('textbox', { name: 'Ad ve soyad' }).fill(person.name)
  await page.getByRole('textbox', { name: 'E-posta adresi' }).fill(person.email)
  await page.getByRole('textbox', { name: 'T.C. kimlik numarası' }).fill(identity)
  await page.getByRole('radio', { name: experienced ? 'Var' : 'Yok', exact: true }).check()
  const verify = page.getByRole('button', { name: 'E-postayı doğrula', exact: true })
  await verify.click()
  const dialog = page.getByRole('dialog', { name: 'E-postayı doğrula' })
  await expect(dialog, 'Verification dialog displays the entered email').toContainText(person.email)
  const [delivery] = await Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.origin === form.origin && /^\/api\/public\/v1\/sessions\/[^/]+\/verify\/email\/start$/u.test(url.pathname) &&
        response.request().method() === 'POST'
    }, { timeout: verificationTimeoutMs }).catch((failure: unknown) => {
      throw new Error('No response to the browser email verification request', { cause: failure })
    }),
    dialog.getByRole('button', { name: 'Kod gönder', exact: true }).click(),
  ])
  expect(delivery.status(), 'Email verification request status').toBe(204)
  const codeInput = dialog.getByLabel('Doğrulama kodu')
  await expect(codeInput, 'Verification code input after email request succeeded').toBeEditable({ timeout: verificationTimeoutMs })
  const code = (await receiveMessage(mailpit, person.email, 'Form doğrulama kodunuz')).match(/\b[0-9]{6}\b/u)?.[0]
  if (!code) throw new Error('The verification message contained no six-digit code')
  await codeInput.fill(code)
  await dialog.getByRole('button', { name: 'Kodu doğrula', exact: true }).click()
  await expect(page.getByText('E-posta doğrulandı', { exact: true })).toBeVisible()
  await next(page)
}

export function testPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>',
  ]
  let source = '%PDF-1.4\n'
  const entries = objects.map((object, index) => {
    const offset = Buffer.byteLength(source).toString().padStart(10, '0')
    source += `${index + 1} 0 obj\n${object}\nendobj\n`
    return `${offset} 00000 n \n`
  })
  const xref = Buffer.byteLength(source)
  source += `xref\n0 4\n0000000000 65535 f \n${entries.join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(source)
}

async function fillAddressAndSubmit(page: Page, person: Applicant) {
  await page.getByRole('textbox', { name: 'Mahalle veya köy', exact: true }).fill('Örnek Mahalle')
  await page.getByRole('textbox', { name: 'Cadde, sokak ve bina no', exact: true }).fill(street)
  const province = page.getByRole('combobox', { name: 'İl', exact: true })
  await province.fill('Ankara')
  await page.getByRole('option', { name: 'Ankara', exact: true }).click()
  const district = page.getByRole('combobox', { name: 'İlçe', exact: true })
  await district.fill('Çankaya')
  await page.getByRole('option', { name: 'Çankaya', exact: true }).click()
  await page.getByRole('textbox', { name: 'Posta kodu', exact: true }).fill('06550')
  await page.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: testPdf() })
  await expect(page.getByText(fileName, { exact: true })).toBeVisible()
  await next(page)
  await expect(page.getByRole('heading', { name: 'Aydınlatma ve açık rıza', exact: true })).toBeVisible()
  await page.getByRole('checkbox').check()
  const received = page.waitForResponse(item => item.url().endsWith('/submit') && item.request().method() === 'POST')
  await page.getByRole('button', { name: 'Yanıtı gönder', exact: true }).click()
  const response = await received
  expect(response.status()).toBe(200)
  await expect(page.getByRole('heading', { name: 'Başvurun alındı', exact: true })).toBeVisible()
  return { ...person, ...receipt.parse(await response.json()) }
}

async function fillOnDesktop(browser: Browser, form: URL, mailpit: URL, ignoreHTTPSErrors: boolean) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR', ignoreHTTPSErrors })
  try {
    const page = await context.newPage()
    const person = applicant('Masaüstü Aday')
    await fillContact(page, form, mailpit, person, true)
    await expect(page.getByRole('heading', { name: 'İş deneyimi', exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: 'Şirket', exact: false }).fill('Örnek Şirket')
    await page.getByRole('textbox', { name: 'Pozisyon', exact: false }).fill('Tasarımcı')
    await next(page)
    return await fillAddressAndSubmit(page, person)
  } finally { await context.close() }
}

async function fillOnMobile(browser: Browser, form: URL, mailpit: URL, ignoreHTTPSErrors: boolean) {
  const mobile: BrowserContextOptions = { viewport: { width: 390, height: 844 }, locale: 'tr-TR', ignoreHTTPSErrors,
    ...(browser.browserType().name() !== 'firefox' && { isMobile: true, hasTouch: true }) }
  const context = await browser.newContext(mobile)
  const person = applicant('Mobil Aday')
  let resumeUrl: URL
  try {
    const page = await context.newPage()
    await fillContact(page, form, mailpit, person, false)
    await expect(page.getByRole('heading', { name: 'Adres ve CV', exact: true })).toBeVisible()
    await page.getByRole('textbox', { name: 'Cadde, sokak ve bina no', exact: true }).fill(street)
    await page.getByRole('button', { name: 'Daha sonra devam et' }).click()
    const dialog = page.getByRole('dialog', { name: 'Daha sonra devam edin' })
    await dialog.getByRole('textbox', { name: 'E-posta adresi' }).fill(person.email)
    await dialog.getByRole('button', { name: 'Bağlantıyı gönder' }).click()
    await expect(dialog.getByText('Devam bağlantısı e-posta adresinize gönderildi.')).toBeVisible()
    const message = await receiveMessage(mailpit, person.email, 'Forma devam bağlantınız')
    const link = message.match(/https?:\/\/[^\s]+\/r\/review#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}(?=\s|$)/u)?.[0]
    if (!link) throw new Error('The resume message contained no form link')
    resumeUrl = new URL(link)
    expect(resumeUrl.origin).toBe(form.origin)
  } finally { await context.close() }

  const resumed = await browser.newContext(mobile)
  try {
    const page = await resumed.newPage()
    const review = await page.goto(resumeUrl.href)
    expect(review?.status()).toBe(200)
    expect(review?.url()).toBe(form.origin + '/r/review')
    await page.getByRole('button', { name: 'Forma devam et', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Adres ve CV', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Cadde, sokak ve bina no', exact: true })).toHaveValue(street)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    return await fillAddressAndSubmit(page, person)
  } finally { await resumed.close() }
}

export async function fillCompanyApplication(form: URL, mailpit: URL, browser?: Browser, fixtureCertificate = false) {
  const ignoreHTTPSErrors = fixtureCertificate && form.protocol === 'https:' && form.hostname === '127.0.0.1'
  const supplied = browser ?? await chromium.launch()
  try {
    const desktop = await fillOnDesktop(supplied, form, mailpit, ignoreHTTPSErrors).catch((failure: unknown) => {
      throw new Error('Desktop form journey failed', { cause: failure })
    })
    const mobile = await fillOnMobile(supplied, form, mailpit, ignoreHTTPSErrors).catch((failure: unknown) => {
      throw new Error('Mobile form journey failed', { cause: failure })
    })
    expect(desktop.submissionId).not.toBe(mobile.submissionId)
    return { desktop, mobile }
  } finally { if (!browser) await supplied.close() }
}

if (import.meta.main) {
  const [form, mailpit] = process.argv.slice(2)
  if (!form || !mailpit) throw new Error('Usage: node company-form.e2e.ts <published Turkish form URL> <Mailpit URL>')
  const { desktop, mobile } = await fillCompanyApplication(new URL(form), new URL(mailpit))
  process.stdout.write(JSON.stringify({ submitted: 2, desktop: desktop.number, mobile: mobile.number, resumed: true }) + '\n')
}
