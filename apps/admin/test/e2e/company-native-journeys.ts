import { randomUUID } from 'node:crypto'
import { v } from '@oxog/vld'
import { expect } from '@playwright/test'
import { receiveMessage } from './company-form.e2e.ts'
import type { withCompanyInstallation } from './company-installation.e2e.ts'
import type { NativePage } from './native-webdriver.ts'

type EditorFixture = Pick<Parameters<Parameters<typeof withCompanyInstallation>[0]>[0],
  'origin' | 'tenant' | 'sampleFormId' | 'editorSignIn' | 'request'>
type Applicant = { readonly name: string; readonly email: string }

const draft = v.object({ schema: v.object({ nodes: v.record(v.object({ label: v.record(v.string()).optional() })) }) })
export const control = 'input,textarea'
const text = 'p,span,div,[role="status"]'
export const button = 'button,[role="button"]'
export const street = 'Örnek Sokak 12'

export async function checkEditor(fixture: EditorFixture, page: NativePage, label: string) {
  const credentials = fixture.editorSignIn
  if (!credentials) throw new Error('Expected organization editor credentials')
  const login = new URL('/admin/login', fixture.origin)
  login.search = new URLSearchParams({ tenant: fixture.tenant, returnTo: '/admin/forms' }).toString()
  await page.goto(login)
  const credentialsInput = { clearOnlyIfPopulated: true }
  await page.fillCharacters('input[type="email"]', credentials.email, undefined, credentialsInput)
  await page.fillCharacters('input[type="password"]', credentials.password, undefined, credentialsInput)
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
  await page.replaceText(control, label, 'Field label')
  await page.click(button, 'Apply changes')
  await expect.poll(async () => Object.entries(await draftNodes()).filter(([id]) => !initial.includes(id))
    .flatMap(([, node]) => Object.values(node.label ?? {})), { timeout: 12_000 }).toContain(label)
  await page.refresh()
  await page.element(button, 'Select ' + label)
}

export function applicant(): Applicant {
  const marker = randomUUID().slice(0, 8)
  return { name: 'Firefox adayı ' + marker, email: `firefox-${marker}@example.test` }
}

const emailCodeInput = '[role="dialog"] input[autocomplete="one-time-code"]:not(:disabled)'
export type FormJourneyStage = 'form-input' | 'email-dialog' | 'email-code' | 'contact-next' | 'experience-next'
type CaptureFormFailure = (stage: FormJourneyStage) => Promise<void>

interface ContactStartDiagnostics {
  recordEmailDialog(): Promise<void>
  capture: CaptureFormFailure
}

async function preserveFormDiagnostics(capture: CaptureFormFailure | undefined, stage: FormJourneyStage) {
  await capture?.(stage).catch(() => {
    process.stderr.write('Could not capture iOS form diagnostics.\n')
  })
}

export async function fillContact(page: NativePage, form: URL, mailpit: URL, person: Applicant, experienced: boolean,
  diagnostics?: ContactStartDiagnostics) {
  let stage: FormJourneyStage = 'form-input'
  try {
    await page.goto(form)
    await page.fillCharacters(control, person.name, 'Ad ve soyad', { wholeTextFirst: true, focusBeforeInput: true })
    await page.fillCharacters(control, person.email, 'E-posta adresi', { focusBeforeInput: true })
    await page.fill(control, '12345098710', 'T.C. kimlik numarası')
    await page.tap('label,[role="radio"]', experienced ? 'Var' : 'Yok')
    stage = 'email-dialog'
    await diagnostics?.recordEmailDialog().catch(() => {
      process.stderr.write('Could not record iOS email dialog input.\n')
    })
    await page.tap(button, 'E-postayı doğrula')
    await page.element('[role="dialog"]')
    const displaysRecipient = await page.script(`
      const dialog = document.querySelector('[role="dialog"]')
      return dialog?.textContent.includes(arguments[0])
    `, [person.email])
    if (!displaysRecipient) throw new Error('The verification dialog did not display the test recipient')
    await page.tap('[role="dialog"] button', 'Kod gönder')
    await expect.poll(() => page.script(`
      const dialog = document.querySelector('[role="dialog"]')
      const request = performance.getEntriesByType('resource')
        .findLast(entry => new URL(entry.name).pathname.endsWith('/verify/email/start'))
      return {
        sent: Boolean(document.querySelector(arguments[0])),
        alert: dialog?.querySelector('[role="alert"]')?.textContent,
        responseStatus: request?.responseStatus
      }
    `, [emailCodeInput]), { timeout: 20_000, message: 'Verification did not reach the email code step' }).toMatchObject({ sent: true })
    stage = 'email-code'
    const code = (await receiveMessage(mailpit, person.email, 'Form doğrulama kodunuz')).match(/\b[0-9]{6}\b/u)?.[0]
    if (!code) throw new Error('The verification message contained no six-digit code')
    await page.fillCharacters(emailCodeInput, code, 'Doğrulama kodu', { focusBeforeInput: true })
    await page.tap('[role="dialog"] button', 'Kodu doğrula')
    await page.element(text, 'E-posta doğrulandı')
    stage = 'contact-next'
    await page.tap(button, 'İleri')
    await page.element('h1,h2,h3', experienced ? 'İş deneyimi' : 'Adres ve CV')
  } catch (error) {
    await preserveFormDiagnostics(diagnostics?.capture, stage)
    throw error
  }
}

export async function fillExperience(page: NativePage, capture?: CaptureFormFailure) {
  const inputOptions = { wholeTextFirst: true, focusBeforeInput: true }
  try {
    await page.fillCharacters(control, 'Örnek Şirket', 'Şirket', inputOptions)
    await page.fillCharacters(control, 'Tasarımcı', 'Pozisyon', inputOptions)
    await page.tap(button, 'İleri')
    await page.element('h1,h2,h3', 'Adres ve CV')
  } catch (error) {
    await preserveFormDiagnostics(capture, 'experience-next')
    throw error
  }
}

export async function fillAddressAndSubmit(page: NativePage, pdfPath: string, droppedPdf?: Uint8Array) {
  await page.fill(control, 'Örnek Mahalle', 'Mahalle veya köy')
  await page.fill(control, street, 'Cadde, sokak ve bina no')
  await page.chooseCombobox('İl', 'Ankara')
  await page.chooseCombobox('İlçe', 'Çankaya')
  await page.fillCharacters(control, '06550', 'Posta kodu', { wholeTextFirst: true, focusBeforeInput: true })
  const fileInput = 'input[type="file"]'
  await page.script(`
    const input = document.querySelector(arguments[0])
    const request = window.fetch.bind(window)
    const requests = []
    window.fetch = async (resource, options) => {
      const url = new URL(resource instanceof Request ? resource.url : String(resource), location.href)
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/public/v1/uploads')) {
        return request(resource, options)
      }
      const observed = { method: options?.method, bytes: options?.body instanceof Blob ? options.body.size : undefined }
      requests.push(observed)
      try {
        const response = await request(resource, options)
        observed.status = response.status
        if (!response.ok) {
          const error = await response.clone().json().catch(() => undefined)
          observed.code = error?.code
        }
        return response
      } catch (error) {
        observed.networkError = error.name
        throw error
      } finally {
        input.setAttribute('data-native-requests', JSON.stringify(requests.slice(-10)))
      }
    }
    for (const event of ['input', 'change']) {
      input.addEventListener(event, () => {
        const files = [...input.files]
        input.setAttribute('data-native-' + event, JSON.stringify(files.map(file => ({
          type: file.type, size: file.size
        }))))
        if (event === 'change') {
          void Promise.all(files.map(file => file.arrayBuffer().then(
            bytes => ({ bytes: bytes.byteLength }),
            error => ({ error: error.name })
          ))).then(reads => input.setAttribute('data-native-reads', JSON.stringify(reads)))
        }
      }, { capture: true, once: true })
    }
  `, [fileInput])
  if (droppedPdf) {
    await page.script(`
      const dropZone = document.querySelector(arguments[0]).closest('[data-file-drop]')
      const bytes = Uint8Array.from(atob(arguments[1]), character => character.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([bytes], 'ornek-cv.pdf', { type: 'application/pdf' }))
      dropZone.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
    `, [fileInput, Buffer.from(droppedPdf).toString('base64')])
  } else {
    await page.upload(fileInput, pdfPath)
  }
  try {
    await page.element('[role="group"][aria-busy="false"] li span', 'ornek-cv.pdf')
  } catch (error) {
    const evidence = await page.script(`
      const input = document.querySelector(arguments[0])
      const group = input?.closest('[role="group"]')
      return {
        inputEvent: input?.getAttribute('data-native-input'),
        changeEvent: input?.getAttribute('data-native-change'),
        selected: input?.files.length,
        alert: group?.querySelector('[role="alert"]')?.textContent,
        busy: group?.getAttribute('aria-busy'),
        reads: input?.getAttribute('data-native-reads'),
        requests: input?.getAttribute('data-native-requests')
      }
    `, [fileInput])
    throw new Error('The PDF was not shown as attached. ' + JSON.stringify(evidence), { cause: error })
  }
  await page.tap(button, 'İleri')
  try {
    await page.element('h1,h2,h3', 'Aydınlatma ve açık rıza')
  } catch (error) {
    const evidence = await page.script(`
      const readText = selector => [...document.querySelectorAll(selector)].map(element => element.textContent.trim())
      return {
        headings: readText('h1,h2,h3'),
        alerts: readText('[role="alert"]'),
        invalidFields: [...document.querySelectorAll('[aria-invalid="true"]')]
          .map(element => element.getAttribute('aria-label') ?? element.getAttribute('aria-labelledby'))
      }
    `)
    throw new Error('The address step did not advance to consent. ' + JSON.stringify(evidence), { cause: error })
  }
  await page.tap('button[role="checkbox"]')
  await page.element('button[role="checkbox"][aria-checked="true"]')
  await page.tap(button, 'Yanıtı gönder')
  await page.element('h1,h2,h3', 'Başvurun alındı')
}
