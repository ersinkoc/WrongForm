import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { receiveMessage, testPdf } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { applicant, button, checkEditor, control, fillAddressAndSubmit, fillContact, street } from './company-native-journeys.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'
import { withFirefox, withNativeDriver } from './native-webdriver.ts'
import type { NativePage } from './native-webdriver.ts'

type Applicant = ReturnType<typeof applicant>

const desktop = { width: 1440, height: 900 }
const mobile = { width: 390, height: 844 }
const [report] = process.argv.slice(2)
const browserDirectory = process.env.WRONGFORM_FIREFOX_PAIR_DIR
const image = process.env.WRONGFORM_IMAGE
if (!report || !browserDirectory || !image) throw new Error('Provide a report path, WRONGFORM_FIREFOX_PAIR_DIR and WRONGFORM_IMAGE.')
const imageId = execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', '--', image], { encoding: 'utf8' }).trim()
const results: { browser: string; version: string; placement: string; publishedResponses: number }[] = []
const writeReport = () => writeFile(report, JSON.stringify({ imageId, results }, null, 2) + '\n')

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
