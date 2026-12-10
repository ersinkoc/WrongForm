import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { chromium, expect } from '@playwright/test'
import { verifyWebhook } from '@wrongform/sdk'
import type { WrongformClient } from '@wrongform/sdk'
import { fillCompanyApplication, receiveMessage } from './company-form.e2e.ts'
import { companyApplication, companyApplicationTitle } from './company-form.fixture.ts'
import { withCompanyInstallation } from './company-installation.e2e.ts'
import { verifyPackagedHttpPolicy } from './http-policy.e2e.ts'

type Applicants = Awaited<ReturnType<typeof fillCompanyApplication>>
type Installation = Parameters<Parameters<typeof withCompanyInstallation>[0]>[0]
type OrganizationRecords = { client: WrongformClient; formId: string; responseId: string; attachmentId: string; exportId: string }
const delivery = v.object({ body: v.string(), timestamp: v.string(), signature: v.string(), webhook: v.string() })
const event = v.object({ type: v.string(), subject: v.object({ type: v.string(), id: v.string() }) })

async function awaitEvidence<Result>(read: () => Result | undefined | Promise<Result | undefined>) {
  for (let attempt = 0; attempt < 75; attempt++) {
    const result = await read()
    if (result !== undefined) return result
    await pause(500)
  }
  throw new Error('The requested delivery or export did not finish in time')
}

async function confirmWebhook(fixture: Installation, hookId: string, secret: string, ids: readonly string[]) {
  const receive = await awaitEvidence(() => {
    const candidates = fixture.webhookLog().trim().split('\n').filter(Boolean).map(line => delivery.parse(JSON.parse(line)))
      .filter(item => item.webhook === hookId)
      .map(item => ({ ...item, event: event.parse(JSON.parse(item.body)) }))
      .filter(item => ids.includes(item.event.subject.id))
    return new Set(candidates.map(item => item.event.subject.id)).size === ids.length ? candidates : undefined
  })
  expect(receive).toHaveLength(ids.length)
  for (const item of receive) {
    expect(item.event).toMatchObject({ type: 'submission.created', subject: { type: 'submission' } })
    expect(await verifyWebhook(item.body, { 'WF-Timestamp': item.timestamp, 'WF-Signature': item.signature }, secret)).toBe(true)
  }
}

async function confirmInbox(fixture: Installation, formId: string, { desktop, mobile }: Applicants) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'tr-TR' })
    await context.addCookies([...fixture.browserCookies])
    await context.addInitScript(() => localStorage.setItem('wrongform.language', 'tr'))
    const page = await context.newPage()
    expect((await page.goto(new URL('/admin/forms/' + formId + '/submissions', fixture.origin).href))?.status()).toBe(200)
    const desktopRow = page.getByRole('button', { name: 'Yanıt ' + desktop.number, exact: true })
    const mobileRow = page.getByRole('button', { name: 'Yanıt ' + mobile.number, exact: true })
    await expect(desktopRow).toBeVisible()
    await expect(mobileRow).toBeVisible()
    await page.getByRole('button', { name: 'Filtreler', exact: true }).click()
    const filters = page.getByRole('dialog', { name: 'Filtreler', exact: true })
    await filters.getByRole('button', { name: 'Koşul ekle', exact: true }).click()
    await filters.getByRole('combobox', { name: 'Alan', exact: true }).click()
    await page.getByRole('option', { name: 'Yanıt', exact: true }).click()
    await filters.getByRole('spinbutton', { name: 'Değer', exact: true }).fill(String(desktop.number))
    await filters.getByRole('button', { name: 'Filtreleri uygula', exact: true }).click()
    await expect(mobileRow).toHaveCount(0)
    await expect(desktopRow).toBeVisible()
    const [desktopDetail, mobileDetail] = await Promise.all([fixture.client.submission(desktop.submissionId), fixture.client.submission(mobile.submissionId)])
    expect(desktopDetail.values).toMatchObject({ experience: 'yes', jobs: [{ company: 'Örnek Şirket', position: 'Tasarımcı' }] })
    expect(mobileDetail.values).toMatchObject({ experience: 'none' })
    expect(mobileDetail.values.jobs).toBeUndefined()
    for (const detail of [desktopDetail, mobileDetail]) {
      expect(detail.values.cv).toMatchObject([{ name: 'ornek-cv.pdf', mime: 'application/pdf' }])
    }
    const attachment = desktopDetail.files.find(file => file.name === 'ornek-cv.pdf')
    if (!attachment) throw new Error('Expected the uploaded PDF attachment')
    await desktopRow.click()
    await page.getByRole('tab', { name: 'Dosyalar', exact: true }).click()
    const path = `/api/v1/files/${attachment.fileId}/download`
    const [download, preflight] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForResponse(response => response.request().method() === 'HEAD' && new URL(response.url()).pathname === path),
      page.getByRole('button', { name: 'İndir', exact: true }).click(),
    ])
    expect(preflight.status()).toBe(200)
    const address = new URL(download.url())
    expect(address.pathname).toBe(path)
    expect([...address.searchParams.keys()]).toEqual(['tenant'])
    const bytes = await readFile(await download.path())
    expect(bytes.length).toBe(attachment.size)
    expect(bytes.subarray(0, 8).toString()).toBe('%PDF-1.4')
    return attachment
  } finally { await browser.close() }
}

async function confirmWorkbook(fixture: Installation, formId: string, { desktop, mobile }: Applicants) {
  const { client } = fixture
  const { id } = await client.createResponseExport(formId, {
    format: 'xlsx', ids: [desktop.submissionId, mobile.submissionId], columns: ['number', 'values.experience'],
  }, randomUUID())
  const job = await awaitEvidence(async () => {
    const current = await client.responseExport(id)
    expect(current.status).not.toBe('failed')
    return current.status === 'ready' ? current : undefined
  })
  expect(job.rowCount).toBe(2)
  const response = await client.downloadResponseExport(id)
  expect(response.status).toBe(200)
  expect(new URL(response.url).pathname).toBe(`/api/v1/exports/${id}/content`)
  const expected = Buffer.from(await response.arrayBuffer())
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'tr-TR' })
    await context.addCookies([...fixture.browserCookies])
    await context.addInitScript(() => localStorage.setItem('wrongform.language', 'tr'))
    const page = await context.newPage()
    const inbox = new URL(`/admin/forms/${formId}/submissions?export=${id}`, fixture.origin)
    expect((await page.goto(inbox.href))?.status()).toBe(200)
    const dialog = page.getByRole('dialog', { name: 'Yanıtları dışa aktar', exact: true })
    const row = dialog.locator('li[data-highlighted="true"]')
    await expect(row).toContainText('XLSX')
    const [download, head] = await Promise.all([
      page.waitForEvent('download'),
      page.waitForResponse(reply => reply.request().method() === 'HEAD' && new URL(reply.url()).pathname === `/api/v1/exports/${id}/content`),
      row.getByRole('button', { name: 'İndir', exact: true }).click(),
    ])
    expect(head.status()).toBe(200)
    const address = new URL(download.url())
    expect(address.pathname).toBe(`/api/v1/exports/${id}/content`)
    expect([...address.searchParams.keys()]).toEqual(['tenant'])
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/u)
    expect((await readFile(await download.path())).equals(expected)).toBe(true)
  } finally { await browser.close() }
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-company-xlsx-'))
  try {
    const workbook = join(directory, 'responses.xlsx')
    await writeFile(workbook, expected, { mode: 0o600 })
    const sheet = execFileSync('unzip', ['-p', workbook, 'xl/worksheets/sheet1.xml'], { encoding: 'utf8' })
    const strings = execFileSync('unzip', ['-p', workbook, 'xl/sharedStrings.xml'], { encoding: 'utf8' })
    const cells = [...strings.matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/gu)].map(match => match[1])
    const rows = [...sheet.matchAll(/<row r="([23])"><c r="A\1"><v>([0-9]+)<\/v><\/c><c r="B\1" t="s"><v>([0-9]+)<\/v><\/c><\/row>/gu)]
      .map(match => [Number(match[2]), cells[Number(match[3])]])
    expect(rows).toEqual([[desktop.number, 'yes'], [mobile.number, 'none']])
  } finally { await rm(directory, { recursive: true, force: true }) }
  return id
}

async function confirmEditor(fixture: Installation) {
  const credentials = fixture.editorSignIn
  if (!credentials) throw new Error('Expected organization editor credentials')
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ locale: 'en-US' })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    const login = new URL('/admin/login', fixture.origin)
    login.search = new URLSearchParams({ tenant: fixture.tenant, returnTo: '/admin/forms' }).toString()
    await page.goto(login.href)
    await page.getByRole('textbox', { name: 'Email address', exact: true }).fill(credentials.email)
    await page.getByLabel(/^Password\b/u).fill(credentials.password)
    const signedIn = page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.origin === login.origin && url.pathname === '/api/v1/auth/login' && response.request().method() === 'POST'
    })
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    expect((await signedIn).status()).toBe(200)
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Forms', exact: true })).toBeVisible()
    await expect(page.locator('iframe')).toHaveCount(0)
    const profile = await context.request.get(new URL('/api/v1/me', fixture.origin).href)
    expect(profile.status()).toBe(200)
    expect(await profile.json()).toMatchObject({ activeTenantId: fixture.tenantId })
    await page.goto(new URL('/admin/forms/' + fixture.sampleFormId, fixture.origin).href)
    await page.getByRole('link', { name: 'Open editor', exact: true }).click()
    await expect(page.getByRole('tab', { name: 'Design', exact: true })).toBeVisible()
    await expect(page.getByText('Editor unavailable', { exact: true })).toHaveCount(0)
  } finally { await browser.close() }
}

async function confirmOrganizationScope(selected: OrganizationRecords, other: OrganizationRecords) {
  const { client, formId, responseId } = selected
  await Promise.all([
    expect(client.form(formId)).resolves.toMatchObject({ value: { id: formId } }),
    expect(client.submission(responseId)).resolves.toMatchObject({ id: responseId }),
    expect(client.form(other.formId)).rejects.toMatchObject({ status: 404 }),
    expect(client.submission(other.responseId)).rejects.toMatchObject({ status: 404 }),
    expect(client.submissionAttachmentLink(other.attachmentId)).rejects.toMatchObject({ status: 404 }),
    expect(client.submissionAttachment(other.attachmentId)).rejects.toMatchObject({ status: 404 }),
    expect(client.downloadResponseExport(other.exportId)).rejects.toMatchObject({ status: 404 }),
  ])
}

const runs = Number(process.argv[2] ?? '1')
const bothPlacements = process.argv[3] === '--placements'
if (!Number.isSafeInteger(runs) || runs < 1) throw new RangeError('Expected a positive number of company application runs')
let sharedRecords: OrganizationRecords | undefined
await withCompanyInstallation(async fixture => {
  if (bothPlacements) await confirmEditor(fixture)
  const form = await fixture.client.createImportedForm({ title: companyApplicationTitle, workspaceId: fixture.workspaceId, schema: companyApplication },
    randomUUID())
  const sessionCookie = fixture.browserCookies.map(({ name, value }) => `${name}=${value}`).join('; ')
  const publishPath = `/forms/${form.id}/publish`
  const publishBody = { expectedDraftRev: form.draftRev }
  const publishKey = randomUUID()
  if (bothPlacements) {
    const response = await fetch(new URL('/api/v1' + publishPath, fixture.origin), {
      method: 'POST',
      headers: {
        Cookie: sessionCookie,
        Origin: fixture.origin.origin,
        'Content-Type': 'application/json',
        'Idempotency-Key': publishKey,
      },
      body: JSON.stringify(publishBody),
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ code: 'auth.csrf_invalid' })
  }
  await fixture.request(publishPath, 'POST', publishBody, undefined, { headers: { 'Idempotency-Key': publishKey } })
  const created = await fixture.client.createWebhook({ name: 'Company application fixture', url: fixture.webhookUrl,
    events: ['submission.created'], formIds: [form.id] }, randomUUID())
  const { webhook, secret } = created.value
  await fixture.client.updateWebhook(webhook.id, { status: 'active' }, created.etag)
  const publicForm = new URL(`/f/${fixture.tenant}/${form.slug}?lang=tr`, fixture.origin)
  if (bothPlacements) await verifyPackagedHttpPolicy(fixture.origin, publicForm, sessionCookie)
  for (let run = 1; run <= runs; run++) {
    const applicants = await fillCompanyApplication(publicForm, fixture.mailpit)
    const responses = [applicants.desktop, applicants.mobile]
    const [attachment, exportId] = await Promise.all([
      confirmInbox(fixture, form.id, applicants),
      confirmWorkbook(fixture, form.id, applicants),
      confirmWebhook(fixture, webhook.id, secret, responses.map(response => response.submissionId)),
      ...responses.map(async response => {
        const receipt = await receiveMessage(fixture.mailpit, response.email, companyApplicationTitle + ' · Yanıtınız alındı')
        expect(receipt).toContain('Yanıt numarası: ' + response.number)
      }),
    ])
    fixture.verifyStoredResponses(form.id, responses.map(response => response.submissionId))
    if (bothPlacements) {
      const pdf = await fixture.client.submissionAttachment(attachment.fileId)
      expect(pdf.type).toBe('application/pdf')
      expect(pdf.size).toBe(attachment.size)
      expect(await pdf.slice(0, 8).text()).toBe('%PDF-1.4')
      const records = { client: fixture.client, formId: form.id, responseId: applicants.desktop.submissionId, attachmentId: attachment.fileId, exportId }
      if (fixture.placement === 'shared') sharedRecords = records
      else {
        if (!sharedRecords) throw new Error('Expected the shared organization fixture')
        await confirmOrganizationScope(sharedRecords, records)
        await confirmOrganizationScope(records, sharedRecords)
      }
    }
    process.stdout.write(JSON.stringify({ run, responses: 2, webhook: 2, receipts: 2, xlsx: 2,
      ...(bothPlacements && { placement: fixture.placement }) }) + '\n')
  }
}, { bothPlacements })
