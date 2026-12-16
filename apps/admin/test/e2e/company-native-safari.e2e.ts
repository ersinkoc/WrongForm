import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { chromium, expect } from '@playwright/test'
import { createWrongformClient, createWrongformRequest } from '@wrongform/sdk'
import type { WrongformClientOptions } from '@wrongform/sdk'
import { withCompanyEditor } from './company-editor.e2e.ts'
import { testPdf } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { applicant, checkEditor, fillAddressAndSubmit, fillContact, fillExperience } from './company-native-journeys.ts'
import type { FormJourneyStage } from './company-native-journeys.ts'
import { withFirefox, withNativeDriver, withSafari } from './native-webdriver.ts'
import type { NativePage } from './native-webdriver.ts'

type WithBrowser = <T>(work: (page: NativePage, version: string) => Promise<T>) => Promise<T>

const fixtureSchema = v.object({ tenantId: v.string(), sampleFormId: v.string(), email: v.string(), password: v.string() })
const cookie = v.object({ value: v.string() })
const mobileScreen = v.object({ userAgent: v.string(), width: v.number(), documentWidth: v.number() })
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

function authenticatedClient(session: string, csrf: string) {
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

async function nativeClient(page: NativePage) {
  const session = cookie.parse(await page.cookie('__Host-wf_session')).value
  const csrf = cookie.parse(await page.cookie('__Host-wf_csrf')).value
  return authenticatedClient(session, csrf)
}

async function publishCompany({ client, request }: ReturnType<typeof authenticatedClient>) {
  const { value: demoForm } = await client.form(sampleFormId)
  const form = await client.createImportedForm({ title: companyApplicationTitle,
    workspaceId: demoForm.workspaceId, schema: companyApplication }, randomUUID())
  await request(`/forms/${form.id}/publish`, 'POST', { expectedDraftRev: form.draftRev }, undefined,
    { headers: { 'Idempotency-Key': randomUUID() } })
  return { client, form }
}

async function prepareMobileCompany(tenant: string) {
  const browser = await chromium.launch()
  try {
    let company: Awaited<ReturnType<typeof publishCompany>> | undefined
    await withCompanyEditor({ origin, tenant, tenantId, sampleFormId, editorSignIn: { email, password } }, browser, async page => {
      const cookies = await page.context().cookies(origin.origin)
      const session = cookie.parse(cookies.find(item => item.name === '__Host-wf_session')).value
      const csrf = cookie.parse(cookies.find(item => item.name === '__Host-wf_csrf')).value
      company = await publishCompany(authenticatedClient(session, csrf))
    })
    if (!company) throw new Error('Expected the published mobile fixture')
    return { ...company, version: browser.version() }
  } finally { await browser.close() }
}

async function checkStandaloneFile(page: NativePage, path: string, size: number) {
  const selector = 'input[data-native-file-check]'
  await page.script(`
    const input = document.createElement('input')
    input.type = 'file'
    input.hidden = true
    input.setAttribute('data-native-file-check', '')
    input.addEventListener('change', async () => {
      try {
        const bytes = await input.files[0].arrayBuffer()
        input.setAttribute('data-native-file-check', String(bytes.byteLength))
      } catch (error) {
        input.setAttribute('data-native-file-check', error.name)
      }
    }, { once: true })
    document.body.append(input)
  `)
  try {
    await page.upload(selector, path)
    let result: unknown
    await expect.poll(async () => {
      result = await page.script('return document.querySelector(arguments[0]).getAttribute("data-native-file-check")', [selector])
      return result
    }, { timeout: 8_000, message: 'The browser must finish reading a standalone file selection' }).not.toBe('')
    if (result === 'NotReadableError') return false
    expect(result).toBe(String(size))
    return true
  } finally { await page.script('document.querySelector(arguments[0])?.remove()', [selector]) }
}

async function recordEmailDialog(page: NativePage) {
  await page.script(`
    const trigger = [...document.querySelectorAll('button[aria-haspopup="dialog"]')]
      .find(button => button.textContent.trim() === 'E-postayı doğrula')
    if (!trigger) return
    const trace = { trigger, events: [], expanded: trigger.getAttribute('aria-expanded') === 'true' }
    window.__wrongformEmailDialogTrace = trace
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click']) {
      document.addEventListener(type, event => {
        if (trace.events.length < 20) trace.events.push({
          type, trusted: event.isTrusted, hitTrigger: trigger.contains(event.target)
        })
      }, { capture: true, passive: true })
    }
    new MutationObserver(changes => {
      if (changes.some(change => change.oldValue === 'true') || trigger.getAttribute('aria-expanded') === 'true') {
        trace.expanded = true
      }
    }).observe(trigger, { attributes: true, attributeOldValue: true, attributeFilter: ['aria-expanded'] })
  `)
}

async function captureFormStartup(page: NativePage, url: URL, directory: string, stage: FormJourneyStage) {
  await mkdir(directory, { recursive: true })
  try {
    const snapshot = await page.script(`
      const [origin, pathname, stage] = arguments
      const resources = performance.getEntriesByType('resource').flatMap(entry => {
        const resource = new URL(entry.name)
        if (resource.origin !== origin || !/^\\/_(runtime|modules|plugins)\\//.test(resource.pathname)) return []
        return [{ path: resource.pathname, status: entry.responseStatus ?? null }]
      })
      const trace = window.__wrongformEmailDialogTrace
      const dialogs = [...document.querySelectorAll('[role="dialog"]')]
      const headings = [...document.querySelectorAll('h1,h2,h3')].map(heading => heading.textContent.trim())
      return {
        stage,
        expectedLocation: location.origin === origin && location.pathname === pathname,
        documentState: document.readyState,
        fieldCount: document.querySelectorAll('input:not([type="hidden"]),textarea').length,
        rootChildCount: document.getElementById('wf-root')?.childElementCount ?? 0,
        nameLabelPresent: [...document.querySelectorAll('label')].some(label => label.textContent?.includes('Ad ve soyad')),
        runtimeBoot: Boolean(document.querySelector('script[data-entry]')),
        importMapShim: Boolean(document.querySelector('script[type="importmap-shim"]')),
        importShimAvailable: typeof window.importShim === 'function',
        resourceCount: resources.length,
        resources: resources.slice(0, 40),
        ...(stage === 'email-dialog' ? { verification: {
          triggerPresent: Boolean(trace?.trigger.isConnected),
          triggerExpanded: trace?.trigger.getAttribute('aria-expanded') === 'true',
          triggerEverExpanded: Boolean(trace?.expanded),
          dialogs: dialogs.length,
          visibleDialogs: dialogs.filter(dialog => dialog.getClientRects().length && getComputedStyle(dialog).visibility !== 'hidden').length,
          events: trace?.events ?? []
        } } : {}),
        ...(stage === 'contact-next' || stage === 'experience-next' ? { transition: {
          contact: headings.includes('İletişim'),
          experience: headings.includes('İş deneyimi'),
          address: headings.includes('Adres ve CV'),
          checkedRadios: document.querySelectorAll('[role="radio"][aria-checked="true"]').length,
          emptyRequiredTextFields: [...document.querySelectorAll('input[required]:not([type="hidden"]),textarea[required]')]
            .filter(field => field.getClientRects().length > 0 && field.value === '').length,
          invalidFields: document.querySelectorAll('[aria-invalid="true"]').length
        } } : {})
      }
    `, [url.origin, url.pathname, stage])
    await writeFile(join(directory, 'form-startup.json'), JSON.stringify(snapshot, null, 2) + '\n')
  } finally {
    await writeFile(join(directory, 'form-startup.png'), await page.screenshot())
  }
}

async function verify(run: WithBrowser, browser: 'safari' | 'firefox', reportPath: string, runOnIPhone?: WithBrowser) {
  const tenant = 'wrongform-demo'
  const company = runOnIPhone ? await prepareMobileCompany(tenant) : await run(async (page, version) => {
    await checkEditor({
      origin, tenant, sampleFormId, editorSignIn: { email, password },
      request: async (...args) => (await nativeClient(page)).request(...args),
    }, page, `Native ${browser} field`)
    return { ...await publishCompany(await nativeClient(page)), version }
  })
  const directory = await mkdtemp(join(browser === 'safari' ? '/private/tmp' : tmpdir(), 'wrongform-native-safari-'))
  try {
    const pdfPath = join(directory, 'ornek-cv.pdf')
    const pdf = testPdf()
    await writeFile(pdfPath, pdf)
    if (browser === 'safari') {
      await chmod(directory, 0o711)
      await chmod(pdfPath, 0o644)
    }
    const journey = await (runOnIPhone ?? run)(async (page, version) => {
      if (!runOnIPhone) expect(version).toBe(company.version)
      const url = new URL(`/f/${tenant}/${company.form.slug}?lang=tr`, origin)
      const diagnostics = runOnIPhone && process.env.WRONGFORM_NATIVE_IOS_DIAGNOSTICS
      const capture = diagnostics ? (stage: FormJourneyStage) => captureFormStartup(page, url, diagnostics, stage) : undefined
      await fillContact(page, url, mailpit, applicant(), true,
        capture ? { recordEmailDialog: () => recordEmailDialog(page), capture } : undefined)
      let ios: { platformVersion: string; viewportWidth: number } | undefined
      if (runOnIPhone) {
        const screen = mobileScreen.parse(await page.script(`
          return {
            userAgent: navigator.userAgent, width: window.innerWidth, documentWidth: document.documentElement.scrollWidth
          }
        `))
        const iosVersion = /iPhone OS (16_0(?:_\d+)?)\b/u.exec(screen.userAgent)?.[1]?.replaceAll('_', '.')
        if (!iosVersion) throw new Error('Expected the iOS 16.0 iPhone Safari user agent')
        expect(screen.width).toBeGreaterThanOrEqual(320)
        expect(screen.width).toBeLessThanOrEqual(430)
        expect(screen.documentWidth).toBeLessThanOrEqual(screen.width)
        ios = { platformVersion: iosVersion, viewportWidth: screen.width }
      }
      await fillExperience(page, capture)
      const canRead = !runOnIPhone && await checkStandaloneFile(page, pdfPath, pdf.byteLength)
      const useNativePicker = browser === 'safari' && canRead
      await fillAddressAndSubmit(page, pdfPath, useNativePicker ? undefined : pdf)
      return { version, ios, attachmentSelection: useNativePicker ? 'native-file-input' : 'browser-drop' }
    })
    const { items } = await company.client.submissions(company.form.id)
    expect(items).toHaveLength(1)
    expect(items[0]?.id).toMatch(/^sub_/u)
    const hostVersion = process.platform === 'darwin'
      ? execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
      : release()
    await writeFile(reportPath, JSON.stringify({
      browser, version: journey.version, platform: journey.ios ? 'ios' : process.platform,
      platformVersion: journey.ios?.platformVersion ?? hostVersion,
      ...(journey.ios && { viewportWidth: journey.ios.viewportWidth }),
      architecture: process.arch, attachmentSelection: journey.attachmentSelection, publishedResponses: items.length,
    }, null, 2) + '\n')
  } finally { await rm(directory, { recursive: true, force: true }) }
}

const firefox = process.env.WRONGFORM_NATIVE_PROOF_FIREFOX
const geckodriver = process.env.WRONGFORM_NATIVE_PROOF_GECKODRIVER
if (firefox && geckodriver) {
  await withNativeDriver(geckodriver, endpoint =>
    verify(work => withFirefox(endpoint, firefox, { width: 1440, height: 900 }, work), 'firefox', report))
} else {
  const deviceId = process.env.WRONGFORM_NATIVE_IOS_DEVICE
  const startupPage = process.env.WRONGFORM_NATIVE_IOS_STARTUP_PAGE
  const reopen = deviceId && startupPage ? () => {
    const url = new URL(startupPage)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/healthz' ||
      url.username || url.password || url.search || url.hash) throw new Error('Expected the iPhone loopback health page')
    const options = { timeout: 20_000, stdio: 'pipe' } as const
    execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', deviceId, 'com.apple.mobilesafari'], options)
    execFileSync('xcrun', ['simctl', 'openurl', deviceId, url.href], options)
  } : undefined
  await verify(work => withSafari(driver.origin, work), 'safari', report,
    deviceId ? work => withSafari(driver.origin, work, deviceId, reopen) : undefined)
}
