import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { expect } from '@playwright/test'
import { createWrongformClient, createWrongformRequest } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'
import { testPdf } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { applicant, button, checkEditor, control, fillAddressAndSubmit, fillContact } from './company-native-journeys.ts'
import { withFirefox, withNativeDriver, withSafari } from './native-webdriver.ts'
import type { NativePage } from './native-webdriver.ts'

type WithBrowser = <T>(work: (page: NativePage, version: string) => Promise<T>) => Promise<T>

const fixtureSchema = v.object({ tenantId: v.string(), sampleFormId: v.string(), email: v.string(), password: v.string() })
const cookie = v.object({ value: v.string() })
const [report, fixturePath, deploymentUrl, mailpitUrl, driverUrl] = process.argv.slice(2)
if (!report || !fixturePath || !deploymentUrl || !mailpitUrl || !driverUrl) {
  throw new Error('Provide paths for the report and fixture, plus deployment, Mailpit and SafariDriver URLs.')
}
const origin = new URL(deploymentUrl)
const mailpit = new URL(mailpitUrl)
const driver = new URL(driverUrl)
if (origin.protocol !== 'https:' || origin.hostname !== '127.0.0.1' ||
    mailpit.hostname !== '127.0.0.1' || driver.hostname !== '127.0.0.1') {
  throw new Error('The native browser proof requires disposable loopback services.')
}
const { tenantId, sampleFormId, email, password } = fixtureSchema.parse(JSON.parse(await readFile(fixturePath, 'utf8')))

async function authenticatedClient(page: NativePage) {
  const session = cookie.parse(await page.cookie('__Host-wf_session')).value
  const csrf = cookie.parse(await page.cookie('__Host-wf_csrf')).value
  const options: WrongformClientOptions = {
    baseUrl: origin.origin, tenantId, csrfToken: () => csrf,
    fetch(input, init) {
      const headers = new Headers(init?.headers)
      headers.set('origin', origin.origin)
      headers.set('cookie', `__Host-wf_session=${session}; __Host-wf_csrf=${csrf}`)
      return fetch(input, { ...init, headers })
    },
  }
  return { client: createWrongformClient(options), request: createWrongformRequest(options) }
}

async function verify(run: WithBrowser, browser: 'safari' | 'firefox', reportPath: string) {
  const tenant = 'wrongform-demo'
  const company = await run(async (page, version) => {
    await checkEditor({
      origin, tenant, sampleFormId, editorSignIn: { email, password },
      request: async (...args) => (await authenticatedClient(page)).request(...args),
    }, page, `Native ${browser} field`)
    const { client, request } = await authenticatedClient(page)
    const { value: demoForm } = await client.form(sampleFormId)
    const form = await client.createImportedForm({ title: companyApplicationTitle,
      workspaceId: demoForm.workspaceId, schema: companyApplication }, randomUUID())
    await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined,
      { headers: { 'Idempotency-Key': randomUUID() } })
    return { client, form, version }
  })
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-native-safari-'))
  try {
    const pdfPath = join(directory, 'ornek-cv.pdf')
    await writeFile(pdfPath, testPdf())
    if (browser === 'safari') await chmod(pdfPath, 0o644)
    await run(async (page, version) => {
      expect(version).toBe(company.version)
      const url = new URL(`/f/${tenant}/${company.form.slug}?lang=tr`, origin)
      await fillContact(page, url, mailpit, applicant(), true)
      await page.element('h1,h2,h3', 'İş deneyimi')
      await page.fill(control, 'Örnek Şirket', 'Şirket')
      await page.fill(control, 'Tasarımcı', 'Pozisyon')
      await page.click(button, 'İleri')
      await fillAddressAndSubmit(page, pdfPath)
    })
    const { items } = await company.client.submissions(company.form.id)
    expect(items).toHaveLength(1)
    expect(items[0]?.id).toMatch(/^sub_/u)
    const platformVersion = process.platform === 'darwin'
      ? execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
      : release()
    await writeFile(reportPath, JSON.stringify({
      browser, version: company.version, platform: process.platform, platformVersion,
      architecture: process.arch, publishedResponses: items.length,
    }, null, 2) + '\n')
  } finally { await rm(directory, { recursive: true, force: true }) }
}

const firefox = process.env.WRONGFORM_NATIVE_PROOF_FIREFOX
const geckodriver = process.env.WRONGFORM_NATIVE_PROOF_GECKODRIVER
if (firefox && geckodriver) {
  await withNativeDriver(geckodriver, endpoint =>
    verify(work => withFirefox(endpoint, firefox, { width: 1440, height: 900 }, work), 'firefox', report))
} else {
  await verify(work => withSafari(driver.origin, work), 'safari', report)
}
