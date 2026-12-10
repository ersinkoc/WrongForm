import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { expect } from '@playwright/test'
import { receiveMessage, testPdf } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'
import { withFirefox, withNativeDriver } from './native-webdriver.ts'
import type { NativePage } from './native-webdriver.ts'

type Installation = Parameters<Parameters<typeof withCompanyInstallation>[0]>[0]
type Applicant = { readonly name: string; readonly email: string }

const draft = v.object({ schema: v.object({ nodes: v.record(v.object({ label: v.record(v.string()).optional() })) }) })
const control = 'input,textarea'
const text = 'p,span,div,[role="status"]'
const button = 'button,[role="button"]'
const street = 'Örnek Sokak 12'
const desktop = { width: 1440, height: 900 }
const mobile = { width: 390, height: 844 }
const [report] = process.argv.slice(2)
const browserDirectory = process.env.WRONGFORM_FIREFOX_PAIR_DIR
const image = process.env.WRONGFORM_IMAGE
if (!report || !browserDirectory || !image) throw new Error('Provide a report path, WRONGFORM_FIREFOX_PAIR_DIR and WRONGFORM_IMAGE.')
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', '--', image], { encoding: 'utf8' }).trim()
const results: { browser: string; version: string; placement: string; publishedResponses: number }[] = []
const writeReport = () => writeFile(report, JSON.stringify({ imageId, results }, null, 2) + '\n')

async function checkEditor(fixture: Installation, page: NativePage, label: string) {
  const credentials = fixture.editorSignIn
  if (!credentials) throw new Error('Expected organization editor credentials')
  const login = new URL('/admin/login', fixture.origin)
  login.search = new URLSearchParams({ tenant: fixture.tenant, returnTo: '/admin/forms' }).toString()
  await page.goto(login)
  await page.fill('input[type="email"]', credentials.email)
  await page.fill('input[type="password"]', credentials.password)
  await page.click(button, 'Sign in')
  await page.click(button, 'Open this organization')
  await page.element('h1,h2', 'Forms')
  expect(await page.cookie('__Host-wf_session')).toMatchObject({ secure: true, httpOnly: true })
  expect(await page.script('return document.querySelectorAll("iframe").length')).toBe(0)
  await page.goto(new URL('/admin/forms/' + fixture.sampleFormId, fixture.origin))
  await page.click('a', 'Open editor')
  await page.element('[role="tab"]', 'Design')

  const draftNodes = async () => {
    const response = await fixture.request(`/forms/${fixture.sampleFormId}/draft`, 'GET')
    return draft.parse(await response.json()).schema.nodes
  }
  const initial = Object.keys(await draftNodes())
  await page.click('[role="tab"]', 'Fields')
  await page.click(button, 'Add Short text')
  await expect.poll(async () => Object.keys(await draftNodes()).length, { timeout: 12_000 }).toBe(initial.length + 1)
  await page.fill(control, label, 'Field label')
  await page.click(button, 'Apply changes')
  await expect.poll(async () => Object.entries(await draftNodes()).filter(([id]) => !initial.includes(id))
    .flatMap(([, node]) => Object.values(node.label ?? {})), { timeout: 12_000 }).toContain(label)
  await page.refresh()
  await page.element(button, 'Select ' + label)
}

function applicant(): Applicant {
  const marker = randomUUID().slice(0, 8)
  return { name: 'Firefox adayı ' + marker, email: `firefox-${marker}@example.test` }
}

async function fillContact(page: NativePage, form: URL, mailpit: URL, person: Applicant, experienced: boolean) {
  await page.goto(form)
  await page.fill(control, person.name, 'Ad ve soyad')
  await page.fill(control, person.email, 'E-posta adresi')
  await page.fill(control, '12345098710', 'T.C. kimlik numarası')
  await page.click('label,[role="radio"]', experienced ? 'Var' : 'Yok')
  await page.click(button, 'E-postayı doğrula')
  await page.click('[role="dialog"] button', 'Kod gönder')
  const code = (await receiveMessage(mailpit, person.email, 'Form doğrulama kodunuz')).match(/\b[0-9]{6}\b/u)?.[0]
  if (!code) throw new Error('The verification message contained no six-digit code')
  await page.fill('[role="dialog"] input', code, 'Doğrulama kodu')
  await page.click('[role="dialog"] button', 'Kodu doğrula')
  await page.element(text, 'E-posta doğrulandı')
  await page.click(button, 'İleri')
}

async function fillAddressAndSubmit(page: NativePage, pdfPath: string) {
  await page.fill(control, 'Örnek Mahalle', 'Mahalle veya köy')
  await page.fill(control, street, 'Cadde, sokak ve bina no')
  await page.fill('input[role="combobox"]', 'Ankara', 'İl')
  await page.click('[role="option"]', 'Ankara')
  await page.fill('input[role="combobox"]', 'Çankaya', 'İlçe')
  await page.click('[role="option"]', 'Çankaya')
  await page.fill(control, '06550', 'Posta kodu')
  await page.upload('input[type="file"]', pdfPath)
  await page.element(text, 'ornek-cv.pdf')
  await page.click(button, 'İleri')
  await page.element('h1,h2,h3', 'Aydınlatma ve açık rıza')
  await page.click('[role="checkbox"],input[type="checkbox"]')
  await page.click(button, 'Yanıtı gönder')
  await page.element('h1,h2,h3', 'Başvurun alındı')
}

async function saveForLater(page: NativePage, form: URL, mailpit: URL, person: Applicant) {
  await fillContact(page, form, mailpit, person, false)
  await page.element('h1,h2,h3', 'Adres ve CV')
  await page.fill(control, street, 'Cadde, sokak ve bina no')
  await page.click(button, 'Daha sonra devam et')
  await page.fill('[role="dialog"] input', person.email, 'E-posta adresi')
  await page.click('[role="dialog"] button', 'Bağlantıyı gönder')
  const message = await receiveMessage(mailpit, person.email, 'Forma devam bağlantınız')
  const link = message.match(/https?:\/\/[^\s]+\/r\/review#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}(?=\s|$)/u)?.[0]
  if (!link || new URL(link).origin !== form.origin) throw new Error('Expected a resume link for the form origin')
  return new URL(link)
}

const directory = await mkdtemp(join(tmpdir(), 'wrongform-native-firefox-'))
try {
  const pdfPath = join(directory, 'ornek-cv.pdf')
  await writeFile(pdfPath, testPdf())
  await writeReport()
  await withNativeDriver(join(browserDirectory, 'geckodriver'), driver => withCompanyInstallation(async fixture => {
    const versions: number[] = []
    for (const channel of ['firefox-current', 'firefox-previous']) {
      const binary = join(browserDirectory, channel, 'firefox', 'firefox')
      const version = await withFirefox(driver, binary, desktop, async (page, version) => {
        process.stdout.write(`Checking ${channel} ${version} on ${fixture.placement} storage.\n`)
        await checkEditor(fixture, page, 'Firefox check ' + version)
        return version
      })
      const form = await fixture.client.createImportedForm({ title: companyApplicationTitle + ' ' + channel,
        workspaceId: fixture.workspaceId, schema: companyApplication }, randomUUID())
      await fixture.request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined,
        { headers: { 'Idempotency-Key': randomUUID() } })
      const publicForm = new URL(`/f/${fixture.tenant}/${form.slug}?lang=tr`, fixture.origin)
      await withFirefox(driver, binary, desktop, async page => {
        await fillContact(page, publicForm, fixture.mailpit, applicant(), true)
        await page.element('h1,h2,h3', 'İş deneyimi')
        await page.fill(control, 'Örnek Şirket', 'Şirket')
        await page.fill(control, 'Tasarımcı', 'Pozisyon')
        await page.click(button, 'İleri')
        await fillAddressAndSubmit(page, pdfPath)
      }, 'tr-TR')
      const resume = await withFirefox(driver, binary, mobile, page => saveForLater(page, publicForm, fixture.mailpit, applicant()), 'tr-TR')
      await withFirefox(driver, binary, mobile, async page => {
        await page.goto(resume)
        await page.click(button, 'Forma devam et')
        await page.element('h1,h2,h3', 'Adres ve CV')
        expect(await page.value(control, 'Cadde, sokak ve bina no')).toBe(street)
        expect(await page.script('return window.innerWidth')).toBe(390)
        expect(await page.script('return document.documentElement.scrollWidth')).toBeLessThanOrEqual(390)
        await fillAddressAndSubmit(page, pdfPath)
      }, 'tr-TR')
      const { items } = await fixture.client.submissions(form.id)
      expect(items).toHaveLength(2)
      fixture.verifyStoredResponses(form.id, items.map(item => item.id))
      results.push({ browser: channel, version, placement: fixture.placement, publishedResponses: items.length })
      versions.push(Number(version.split('.')[0]))
      await writeReport()
    }
    expect(versions[1]).toBeGreaterThan(0)
    expect(versions[0]).toBe((versions[1] ?? 0) + 1)
  }, { bothPlacements: true, https: true }))
  expect(results).toHaveLength(4)
} finally { await rm(directory, { recursive: true, force: true }) }
