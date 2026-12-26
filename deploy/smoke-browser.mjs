import { setTimeout as delay } from 'node:timers/promises'
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium, expect } from '@playwright/test'
import { exercisePurchaseWorkflow } from '../apps/admin/test/e2e/workflow.e2e.ts'
import { totpCode } from '../packages/kernel/src/identity/totp-code.ts'

const [phase, origin, totpFile, mailbox, mode] = process.argv.slice(2)
if ((phase !== 'setup' && phase !== 'login') || !origin || !totpFile) {
  throw new Error('Expected the smoke phase, application origin and TOTP state path')
}

const email = 'browser-packaging@example.test'
let password = mode === '--browser' ? '🌿'.repeat(1_024) : 'WrongForm browser packaging fixture password'
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const platformPath = '/admin/platform/tenants'

function verificationCode(secret, counter) {
  if (!/^[A-Z2-7]+$/u.test(secret)) throw new Error('Invalid authenticator seed')
  const bits = Array.from(secret, digit => alphabet.indexOf(digit).toString(2).padStart(5, '0')).join('')
  const seed = Buffer.from(Array.from(bits.matchAll(/.{8}/gu), ([byte]) => Number.parseInt(byte, 2)))
  return totpCode(seed, counter)
}

async function readSignInCookies(context) {
  const cookies = await context.cookies(origin)
  const session = cookies.find(cookie => cookie.name === '__Host-wf_session')
  const csrf = cookies.find(cookie => cookie.name === '__Host-wf_csrf')
  if (!session?.value || !csrf?.value) throw new Error('Missing sign-in cookies')
  expect(cookies.some(cookie => cookie.name === 'wf_session' || cookie.name === 'wf_csrf')).toBe(false)
  for (const cookie of [session, csrf]) {
    const { domain, path, secure, sameSite, httpOnly } = cookie
    expect({ domain, path, secure, sameSite, httpOnly }).toEqual({
      domain: new URL(origin).hostname, path: '/', secure: true, sameSite: 'Lax', httpOnly: cookie === session,
    })
  }
  return { session: session.value, csrf: csrf.value }
}

const browser = await chromium.launch()
let step = 'open the administration page'
try {
  const saved = phase === 'login' ? JSON.parse(readFileSync(totpFile, 'utf8')) : null
  const context = await browser.newContext({ locale: 'en-US' })
  const page = await context.newPage()
  let editorPath
  page.setDefaultTimeout(15_000)
  const openingAddress = new URL(platformPath + '?source=smoke#signed-in', origin)
  await page.goto(openingAddress.href)

  if (phase === 'setup') {
    step = 'open the packaged external approval page'
    const action = await browser.newPage({ locale: 'en-US' })
    try {
      const loaded = await action.goto(new URL('/a/review?d=approved#' + 'A'.repeat(43), origin).href)
      expect(loaded?.status()).toBe(200)
      expect(loaded?.headers()['referrer-policy']).toBe('no-referrer')
      await expect(action.getByRole('heading', { name: 'Review request', exact: true })).toBeVisible()
      await expect(action.getByRole('status')).toHaveText('This approval link is unavailable.')
    } finally { await action.close() }
    step = 'load the administration tab icon'
    const icon = await page.locator('link[rel="icon"]').getAttribute('href')
    const iconUrl = icon && new URL(icon, origin)
    if (!iconUrl || iconUrl.origin !== origin || iconUrl.pathname !== '/admin/favicon.png') {
      throw new Error('The administration page did not declare its packaged icon')
    }
    const asset = await page.request.get(iconUrl.href)
    if (asset.status() !== 200 || asset.headers()['content-type'] !== 'image/png') {
      throw new Error('The administration icon is missing from the package')
    }
    step = 'open the installation wizard'
    await page.getByRole('heading', { name: 'Set up WrongForm', exact: true }).waitFor()
    const setupAddress = new URL(page.url())
    expect(setupAddress.searchParams.get('returnTo')).toBe(platformPath + openingAddress.search)
    expect(new URLSearchParams(setupAddress.hash.slice(1)).get('returnTo')).toBe(openingAddress.hash.slice(1))
    await expect(page).toHaveTitle('Set up WrongForm | WrongForm')
    await page.getByRole('combobox', { name: 'Language' }).click()
    await page.getByRole('option', { name: 'Türkçe' }).click()
    await expect(page).toHaveTitle('WrongForm kurulumu | WrongForm')
    await page.getByRole('combobox', { name: 'Dil' }).click()
    await page.getByRole('option', { name: 'English' }).click()
    await expect(page).toHaveTitle('Set up WrongForm | WrongForm')
    step = 'read the installation key instructions on a narrow screen'
    const viewport = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    const keyHelp = page.getByText('Find the key in Docker Compose', { exact: true })
    const keyCommand = page.getByText('docker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key', { exact: true })
    await expect(keyCommand).toBeHidden()
    await keyHelp.press('Enter')
    await expect(keyCommand).toBeVisible()
    expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
    await keyHelp.press('Enter')
    if (viewport) await page.setViewportSize(viewport)
    step = 'fill the installation fields'
    await page.getByLabel('Installation key').fill(readFileSync(0, 'utf8').trim())
    await page.getByRole('textbox', { name: 'Public URL', exact: true }).fill(origin)
    await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Packaging test')
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel(/^Password\b/u).fill(password)
    await page.getByLabel('Confirm password').fill(password)
    const smtpUrl = page.getByLabel('SMTP server URL')
    await expect(smtpUrl).toBeHidden()
    if (mailbox) {
      await page.getByText('SMTP (optional)', { exact: true }).press('Enter')
      await smtpUrl.fill('smtp://mailpit:1025')
      await page.getByLabel('SMTP sender').fill('wrongform@example.test')
    }
    step = 'submit the first administrator'
    const [submitted] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/setup' && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Create administrator', exact: true }).click(),
    ])
    if (submitted.status() !== 204) throw new Error('Setup request was rejected')
  }

  step = 'open the sign-in page'
  await page.getByRole('heading', { name: 'Platform administration', exact: true }).waitFor()
  const signInAddress = new URL(page.url())
  expect(signInAddress.searchParams.get('returnTo')).toBe(platformPath + openingAddress.search)
  expect(new URLSearchParams(signInAddress.hash.slice(1)).get('returnTo')).toBe(openingAddress.hash.slice(1))
  await expect(page).toHaveTitle('Platform administration | WrongForm')
  if (!mailbox) await expect(page.getByRole('link', { name: 'Sign in with an email link' })).toHaveCount(0)
  if (mailbox && saved) {
    step = 'request an administrator sign-in link'
    await page.getByRole('link', { name: 'Sign in with an email link' }).click()
    await expect(page).toHaveTitle('Platform administration by email | WrongForm')
    await page.getByLabel('Email address').fill(email)
    await page.getByRole('button', { name: 'Send link' }).click()
    step = 'read the administrator sign-in link from Mailpit'
    let link
    await expect.poll(async () => {
      const { messages } = await (await fetch(new URL('/api/v1/messages', mailbox), { signal: AbortSignal.timeout(3_000) })).json()
      const message = messages.find(candidate => candidate.To.some(recipient => recipient.Address === email))
      if (!message) return false
      const { Text, HTML } = await (await fetch(new URL('/api/v1/message/' + encodeURIComponent(message.ID), mailbox),
        { signal: AbortSignal.timeout(3_000) })).json()
      link = Text.split(/\r?\n/u).find(line => line.startsWith(saved.publicUrl + '/api/v1/auth/magic-link/review#'))
      return Boolean(link && HTML.includes(`href="${link}"`))
    }, { timeout: 15_000 }).toBe(true)
    step = 'confirm the administrator sign-in link'
    // Docker may assign a different host port after a restart.
    const delivered = new URL(link)
    const review = await page.goto(new URL(delivered.pathname + delivered.hash, origin).href)
    expect(new URL(review.url()).pathname).toBe('/api/v1/auth/magic-link/review')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  } else {
    step = 'sign in with the administrator password'
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel(/^Password\b/u).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  step = 'open the authenticator challenge'
  await page.getByRole('heading', { name: 'Verify your identity', exact: true }).waitFor()
  await expect(page).toHaveTitle('Verify your identity | WrongForm')
  step = 'read the pending sign-in cookie policy'
  const pendingCookies = await readSignInCookies(page.context())

  step = 'verify the authenticator'
  async function freshCounter(after = -1) {
    const now = Date.now()
    const current = Math.floor(now / 30_000)
    const remaining = 30_000 - (now % 30_000)
    const earliest = remaining < 5_000 ? current + 1 : current
    const target = Math.max(earliest, after + 1)
    if (target > current) await delay(target * 30_000 - now + 50)
    return Math.floor(Date.now() / 30_000)
  }
  if (!saved) {
    await page.getByRole('button', { name: 'Set up an authenticator', exact: true }).click()
    const secret = await page.getByLabel('Setup key').inputValue()
    await expect(page).toHaveTitle('Set up an authenticator | WrongForm')
    const qr = page.getByRole('img', { name: 'Authenticator setup QR code' })
    await expect(qr).toBeVisible()
    await expect.poll(() => qr.evaluate(canvas => {
      const context = canvas.getContext('2d')
      if (!context) return false
      const [edge, , , opacity] = context.getImageData(15, 15, 1, 1).data
      const [finder] = context.getImageData(16, 16, 1, 1).data
      return edge === 255 && opacity === 255 && finder === 0
    })).toBe(true)
    const counter = await freshCounter()
    await page.getByLabel('Verification code').fill(verificationCode(secret, counter))
    await page.getByRole('button', { name: 'Confirm setup', exact: true }).click()
    await page.getByRole('heading', { name: 'Recovery codes', exact: true }).waitFor()
    await expect(page).toHaveTitle('Recovery codes | WrongForm')
    await page.getByText(/^Save these 10 recovery codes now\./u).waitFor()
    const recoveryCode = mode === '--browser-passkey' ? await page.locator('code').first().textContent() : undefined
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    writeFileSync(totpFile, JSON.stringify({ secret, counter, publicUrl: origin, recoveryCode }), { flag: 'wx', mode: 0o600 })
  } else {
    const { secret, counter } = saved
    // A fresh login can happen within the enrollment code's validity window.
    const next = await freshCounter(counter)
    await page.getByLabel('Verification code').fill(verificationCode(secret, next))
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
  }

  step = 'open the platform after MFA'
  await page.waitForURL(openingAddress.href)
  await page.getByRole('heading', { name: 'Platform tenants', exact: true }).waitFor()
  await expect(page.getByRole('banner').getByRole('button', { name: /@/ })).toBeVisible()
  await expect(page).toHaveTitle('Platform tenants | WrongForm')
  step = 'verify session rotation after the authenticator'
  const verifiedCookies = await readSignInCookies(page.context())
  expect(verifiedCookies.session !== pendingCookies.session && verifiedCookies.csrf !== pendingCookies.csrf).toBe(true)
  step = 'read detailed platform readiness after MFA'
  const platformHealth = await page.request.get(new URL('/api/platform/v1/health', origin).href)
  expect(platformHealth.status()).toBe(200)
  expect(await platformHealth.json()).toEqual({
    status: 'ready', checks: { postgres: 'ready', migrations: 'ready', criticalPlugins: 'ready' },
  })
  if (!saved) writeFileSync(totpFile + '.first-login', String(Math.floor(Date.now() / 1000)), { flag: 'wx', mode: 0o600 })
  step = 'read the platform audit integrity card'
  await page.goto(new URL('/admin/platform/jobs', origin).href)
  const auditChecks = page.getByRole('region', { name: 'Audit integrity', exact: true })
  await expect(auditChecks).toBeVisible()
  await expect(auditChecks.getByRole('button', { name: 'Refresh check results', exact: true })).toBeVisible()
  await page.goto(new URL(platformPath, origin).href)
  step = 'read the enrolled authenticator status'
  await page.getByRole('link', { name: 'Account security', exact: true }).click()
  await page.getByText('Your authenticator is active.', { exact: true }).waitFor()
  await expect(page.getByRole('banner').getByRole('button', { name: /@/ })).toBeVisible()
  await expect(page).toHaveTitle('Account security | WrongForm')
  await expect(page.getByRole('button', { name: 'Set up an authenticator', exact: true })).toHaveCount(0)
  if (mode === '--browser-passkey' && saved) {
    step = 'change the local password from account security'
    const previous = password
    const next = 'WrongForm browser packaging replacement fixture password'
    const session = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_session')?.value
    await page.getByRole('button', { name: 'Change password', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Change password', exact: true })
    await dialog.getByLabel(/^Current password\b/u).fill(previous)
    await dialog.getByLabel(/^New password\b/u).fill(next)
    await dialog.getByLabel(/^Confirm new password\b/u).fill(next)
    await dialog.getByRole('button', { name: 'Save password', exact: true }).click()
    await expect(page.getByText('Password updated.', { exact: true })).toBeVisible()
    expect(session).toBeTruthy()
    expect((await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_session')?.value).toBe(session)
    const anonymous = await browser.newContext()
    try {
      const login = new URL('/api/v1/auth/login', origin).href
      expect((await anonymous.request.post(login, { data: { email, password: previous } })).status()).toBe(401)
    } finally { await anonymous.close() }
    password = next
    process.stdout.write('Account password change and previous password rejection passed.\n')
  }
  await page.goBack()
  await expect(page).toHaveTitle('Platform tenants | WrongForm')
  if (!saved) {
    step = 'prepare the organization fixture'
    const csrf = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_csrf')?.value
    if (!csrf) throw new Error('Missing workflow fixture authorization')
    async function post(path, data, headers = {}) {
      const result = await page.request.post(new URL(path, origin).href, { data, headers: { 'X-WF-CSRF': csrf, ...headers } })
      if (!result.ok()) throw new Error(`Fixture request ${path} rejected with ${result.status()}`)
      return result.status() === 204 ? undefined : result.json()
    }
    const profile = await (await page.request.get(new URL('/api/v1/me', origin).href)).json()
    const limits = { forms: null, members: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
    await post('/api/platform/v1/plans', { id: 'workflow-smoke', name: 'Workflow smoke fixture', limits })
    const tenant = await post('/api/platform/v1/tenants', {
      slug: 'workflow-smoke', name: 'Workflow test organization', planId: 'workflow-smoke', ownerUserId: profile.user.id,
    })
    await post('/api/v1/session/switch-tenant', { tenantId: tenant.id })
    step = 'check response encryption from organization settings'
    await page.goto(new URL('/admin/settings/general?section=data', origin).href)
    const encryption = page.getByRole('region', { name: 'Response encryption', exact: true })
    await encryption.getByRole('button', { name: 'Check key access', exact: true }).click()
    await expect(encryption.getByRole('status')).toHaveText('No response key has been created yet.')
    process.stdout.write('Organization response encryption check passed.\n')
    step = 'open a workflow draft in the packaged organization portal'
    const workspaces = await page.request.get(new URL('/api/v1/forms/workspace-options', origin).href)
    if (!workspaces.ok()) throw new Error('Missing fixture workspace')
    const { items } = await workspaces.json()
    const form = await post('/api/v1/forms', { title: 'Workflow fixture form', workspaceId: items[0].id })
    editorPath = '/admin/forms/' + form.id + '/builder'
    await page.goto(new URL('/admin/forms/' + form.id, origin).href)
    await page.getByRole('link', { name: 'Workflows', exact: true }).click()
    await page.getByRole('button', { name: 'New workflow', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Expense approval')
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    await page.getByRole('link', { name: 'Expense approval, Draft', exact: true }).waitFor()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Expense review')
    await page.getByRole('switch', { name: 'Show progress to the respondent' }).click()
    await page.getByRole('switch', { name: 'Email status updates to the verified respondent' }).click()
    await page.getByRole('combobox', { name: 'Steps visible to the respondent', exact: true }).click()
    await page.getByRole('option', { name: 'Completed public steps', exact: true }).click()
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    const palette = page.getByRole('dialog', { name: 'Add step', exact: true })
    await palette.getByRole('combobox', { name: 'Step type' }).click()
    await page.getByRole('option', { name: 'Set status', exact: true }).click()
    await palette.getByRole('button', { name: 'Add step', exact: true }).click()
    await page.getByRole('textbox', { name: 'Step name' }).fill('Mark reviewed')
    await page.getByRole('combobox', { name: 'New response status' }).click()
    await page.getByRole('option', { name: 'In review', exact: true }).click()
    await page.getByRole('switch', { name: 'Show this step to the respondent' }).click()
    await page.getByRole('button', { name: 'Add connection', exact: true }).click()
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('done')
    await page.getByRole('textbox', { name: 'Condition (optional)', exact: true }).fill('true')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Draft saved', { exact: true }).waitFor()
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Workflow name' })).toHaveValue('Expense review')
    await expect(page.getByRole('switch', { name: 'Show progress to the respondent' })).toBeChecked()
    await expect(page.getByRole('switch', { name: 'Email status updates to the verified respondent' })).toBeChecked()
    await page.getByRole('button', { name: /Mark reviewed/u }).click()
    await expect(page.getByRole('combobox', { name: 'New response status' })).toHaveText('In review')
    await expect(page.getByRole('switch', { name: 'Show this step to the respondent' })).toBeChecked()
    await expect(page.getByRole('textbox', { name: 'Result', exact: true })).toHaveValue('done')
    await expect(page.getByRole('textbox', { name: 'Condition (optional)', exact: true })).toHaveValue('true')
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('invalid-result')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Correct the workflow before publishing.', { exact: true }).waitFor()
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('done')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Version 1 published', { exact: true }).waitFor()
    step = 'inspect the immutable versions without replacing unsaved draft edits'
    await page.getByRole('textbox', { name: 'Step name' }).fill('Mark reviewed second')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Version 2 published', { exact: true }).waitFor()
    await page.getByRole('textbox', { name: 'Step name' }).fill('Unsaved name')
    await page.getByRole('button', { name: 'Version history', exact: true }).click()
    const history = page.getByRole('dialog', { name: 'Workflow version history', exact: true })
    await expect(history.getByRole('button', { name: /Mark reviewed second/u })).toBeVisible()
    await history.getByRole('combobox', { name: 'Version', exact: true }).click()
    await page.getByRole('option', { name: /Version 1 ·/u }).click()
    await expect(history.getByRole('button', { name: /Mark reviewed Start/u })).toBeVisible()
    await expect(history.getByRole('button', { name: 'Automatic layout', exact: true })).toHaveCount(0)
    await history.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Step name' })).toHaveValue('Unsaved name')
    step = 'publish the workflow fixture form and submit a response'
    const formPath = '/api/v1/forms/' + form.id
    const draftResponse = await page.request.get(new URL(formPath + '/draft', origin).href)
    if (!draftResponse.ok()) throw new Error('Missing fixture form draft')
    const { schema } = await draftResponse.json()
    const firstPage = schema.pages[0].id
    const { rev } = await post(formPath + '/ops', { baseRev: form.draftRev, tx: { txId: 'workflow-smoke-input', source: 'user', ops: [
      { opId: 'workflow-smoke-insert', op: { kind: 'node.insert', parent: { page: firstPage }, descendants: [], index: 0,
        node: { id: 'nd_01ARZ3NDEKTSV4RRFFQ69G5FAV', key: 'request_title', kind: 'field', type: 'core-fields/text', typeVersion: 1,
          props: {}, label: { en: 'Request title' }, layout: { span: 12 } } } },
      { opId: 'workflow-smoke-editable', op: { kind: 'node.insert', parent: { page: firstPage }, descendants: [], index: 1,
        node: { id: 'nd_01ARZ3NDEKTSV4RRFFQ69G5FAW', key: 'reply_note', kind: 'field', type: 'core-fields/text', typeVersion: 1,
          props: {}, label: { en: 'Reply note' }, layout: { span: 12 }, logic: { required: true } } } },
    ] } })
    await post(formPath + '/publish', { expectedDraftRev: rev })
    const { url } = await post(formPath + '/links', { kind: 'single_use' })
    const token = new URL(url).pathname.split('/').at(-1)
    const respondent = await post('/api/public/v1/sessions', { link: { token } })
    const submitPath = '/api/public/v1/sessions/' + respondent.bootstrap.session.id + '/submit'
    const submitInput = {
      values: { request_title: 'Fixture response', reply_note: 'Original note' }, visitedPages: [firstPage], clientDurationMs: 2000,
    }
    const submitHeaders = { Authorization: 'Bearer ' + respondent.sessionToken, 'Idempotency-Key': 'workflow-smoke-respondent' }
    const receipt = await post(submitPath, submitInput, submitHeaders)
    step = 'replay the accepted tracking token'
    const replay = await post(submitPath, submitInput, submitHeaders)
    expect(receipt.trackingToken).toMatch(/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/u)
    expect(replay.trackingToken).toBe(receipt.trackingToken)
    step = 'load the public tracking application'
    const tracking = await browser.newPage({ locale: 'en-US' })
    tracking.setDefaultTimeout(15_000)
    const trackingApi = new URL('/api/public/v1/response-status', origin).href
    let statusReads = 0
    tracking.on('request', request => { if (request.url() === trackingApi) statusReads++ })
    let releaseChunk
    const pendingChunk = new Promise(resolve => { releaseChunk = resolve })
    await tracking.route(/\/_runtime\/assets\/tracking-page-[\w-]+\.js$/u, async route => {
      await pendingChunk
      await route.abort()
    }, { times: 1 })
    let trackingShell
    try {
      trackingShell = await tracking.goto(new URL('/s/status#' + receipt.trackingToken, origin).href, { waitUntil: 'commit' })
      step = 'show the tracking page loading state'
      await expect(tracking.getByRole('status')).toHaveText('Opening link…')
    } finally { releaseChunk() }
    step = 'recover from a failed public tracking module request'
    await expect(tracking.getByRole('alert')).toHaveText('This link could not be opened.')
    expect(statusReads).toBe(0)
    const statusRequest = tracking.waitForRequest(request => request.url() === trackingApi)
    await tracking.getByRole('button', { name: 'Reload page', exact: true }).click()
    step = 'read the public tracking application heading after HTTP ' + trackingShell?.status()
    expect(trackingShell?.status()).toBe(200)
    expect(trackingShell?.url()).toBe(new URL('/s/status', origin).href)
    expect((await (await statusRequest).allHeaders()).authorization === 'Bearer ' + receipt.trackingToken).toBe(true)
    await tracking.getByRole('heading', { name: 'Track response', exact: true }).waitFor()
    step = 'read the initial status from the tracking page'
    await tracking.getByText('New', { exact: true }).waitFor()
    step = 'verify the public tracking metadata fields'
    const statusDocument = await tracking.request.get(trackingApi, { headers: { Authorization: 'Bearer ' + receipt.trackingToken } })
    expect(statusDocument.headers()['cache-control']).toBe('no-store')
    expect(Object.keys(await statusDocument.json()).sort()).toEqual(['number', 'status', 'submittedAt'])
    step = 'read the new tracking fragment and remove the previous response'
    await tracking.evaluate(() => { window.location.hash = 'X'.repeat(43) + '.' + 'Y'.repeat(43) })
    await expect(tracking.getByText('New', { exact: true })).toHaveCount(0)
    await expect(tracking.getByRole('status')).toHaveText('This tracking link is unavailable.')
    step = 'restore the tracking response by going back'
    await tracking.goBack()
    await expect(tracking.getByText('New', { exact: true })).toBeVisible()

    step = 'start the workflow in the response inbox and verify its result'
    await page.goto(new URL('/admin/forms/' + form.id + '/submissions', origin).href)
    await page.getByRole('button', { name: 'Response ' + receipt.number, exact: true }).click()
    await page.getByRole('tab', { name: 'Workflows', exact: true }).click()
    await page.getByRole('combobox', { name: 'Choose a workflow' }).click()
    await page.getByRole('option', { name: 'Expense review', exact: true }).click()
    await page.getByRole('button', { name: 'Start workflow', exact: true }).click()
    const responsePath = '/api/v1/submissions/' + receipt.submissionId
    await expect.poll(async () => {
      const result = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
      return result.ok() ? (await result.json()).runs[0]?.status : result.status()
    }, { timeout: 15_000 }).toBe('completed')
    await page.getByRole('button', { name: 'Refresh runs', exact: true }).click()
    await page.getByText('Completed', { exact: true }).waitFor()
    const updated = await (await page.request.get(new URL(responsePath, origin).href)).json()
    expect(updated.status).toBe('in_review')
    step = 'refresh the public tracking status after an actual workflow update'
    await tracking.getByRole('button', { name: 'Refresh status', exact: true }).click()
    await tracking.getByText('In review', { exact: true }).waitFor()
    await tracking.getByText('Mark reviewed second', { exact: true }).waitFor()
    await tracking.close()
    step = 'complete an approval task from the response inbox'
    await page.goto(new URL('/admin/forms/' + form.id + '/workflows', origin).href)
    step = 'create the approval workflow'
    await page.getByRole('button', { name: 'New workflow', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Team approval')
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    await page.getByRole('link', { name: 'Team approval, Draft', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    await palette.getByRole('combobox', { name: 'Step type' }).click()
    step = 'select the Approval step'
    await page.getByRole('option', { name: 'Approval', exact: true }).click()
    await palette.getByRole('button', { name: 'Add step', exact: true }).click()
    await page.getByRole('textbox', { name: 'Step name' }).fill('Approve request')
    step = 'choose the approval recipient kind'
    await page.getByRole('combobox', { name: 'Recipient 1', exact: true }).click()
    await page.getByRole('option', { name: 'Organization user', exact: true }).click()
    step = 'find an eligible member by name'
    const member = page.getByRole('combobox', { name: 'Member', exact: true })
    await page.getByRole('textbox', { name: 'Search members', exact: true }).fill('Packag')
    await member.click()
    await page.getByRole('option', { name: 'Packaging test', exact: true }).click()
    step = 'choose the response field reviewers may edit'
    await page.getByRole('button', { name: 'Editable form fields', exact: true }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Reply note', exact: true }).click()
    await page.keyboard.press('Escape')
    step = 'configure the deadline and automatic reassignment'
    await page.getByRole('switch', { name: 'Set a deadline', exact: true }).click()
    await page.getByRole('switch', { name: 'Escalate an undecided task', exact: true }).click()
    const escalationRole = page.getByRole('combobox', { name: 'Role', exact: true })
    await escalationRole.click()
    const availableRole = page.getByRole('listbox').getByRole('option').first()
    const roleLabel = await availableRole.innerText()
    await availableRole.click()
    step = 'save the approval workflow'
    await page.getByRole('button', { name: 'Add connection', exact: true }).click()
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('*')
    step = 'build a transition condition using the published form field'
    const condition = page.getByRole('textbox', { name: 'Condition (optional)', exact: true })
    await page.getByRole('button', { name: 'Insert reference', exact: true }).click()
    await page.getByRole('menuitem', { name: /Request title/u }).click()
    await expect(condition).toHaveValue('request_title')
    await condition.fill('')
    await page.getByRole('button', { name: 'Build condition', exact: true }).click()
    const visualCondition = page.getByRole('dialog', { name: 'Condition (optional)', exact: true })
    await visualCondition.getByRole('combobox', { name: 'When to match', exact: true }).click()
    await page.getByRole('option', { name: 'When a condition matches', exact: true }).click()
    await visualCondition.getByRole('combobox', { name: 'Field to compare', exact: true }).click()
    await page.getByRole('option', { name: 'Request title', exact: true }).click()
    await visualCondition.getByRole('textbox', { name: 'Compare with', exact: true }).fill('Fixture response')
    await visualCondition.getByRole('button', { name: 'Use condition', exact: true }).click()
    await expect(condition).toHaveValue(/request_title.*Fixture response/u)
    await page.getByText('Response status after the workflow', { exact: true }).click()
    await page.getByRole('combobox', { name: 'Completed', exact: true }).click()
    await page.getByRole('option', { name: 'Closed', exact: true }).click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Draft saved', { exact: true }).waitFor()
    await page.reload()
    await page.getByRole('button', { name: /Approve request/u }).click()
    step = 'restore the saved approver name after reload'
    await expect(member).toHaveText('Packaging test')
    await expect(escalationRole).toHaveText(roleLabel)
    await expect(page.getByRole('spinbutton', { name: 'Escalate after', exact: true })).toHaveValue('4')
    if (mailbox) {
      step = 'enable the member workflow email channel'
      await page.getByRole('button', { name: /^Notifications/u }).click()
      const emailChannel = page.getByRole('switch', { name: 'Workflow emails', exact: true })
      await expect(emailChannel).not.toBeChecked()
      await emailChannel.click()
      await expect(emailChannel).toBeChecked()
      const dailyDigest = page.getByRole('switch', { name: 'Send one daily digest', exact: true })
      await expect(dailyDigest).not.toBeChecked()
      await dailyDigest.click()
      await expect(dailyDigest).toBeChecked()
      await dailyDigest.click()
      await expect(dailyDigest).not.toBeChecked()
      await page.keyboard.press('Escape')
    }
    step = 'publish the approved configuration'
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Version 1 published', { exact: true }).waitFor()
    step = 'subscribe to live notifications on the installation URL'
    let notificationSubscriptionReady = false
    const watchNotificationSubscription = socket => {
      if (new URL(socket.url()).pathname !== '/api/v1/realtime') return
      let watchingNotifications = false
      socket.on('framesent', ({ payload }) => {
        if (typeof payload === 'string' && JSON.parse(payload).t === 'watchNotifications') watchingNotifications = true
      })
      socket.on('framereceived', ({ payload }) => {
        if (watchingNotifications && typeof payload === 'string' && JSON.parse(payload).t === 'notificationsChanged') {
          notificationSubscriptionReady = true
        }
      })
    }
    page.on('websocket', watchNotificationSubscription)
    await page.goto(new URL('/admin/forms/' + form.id + '/submissions', origin).href)
    await expect.poll(() => notificationSubscriptionReady, { timeout: 15_000 }).toBe(true)
    page.off('websocket', watchNotificationSubscription)
    await page.getByRole('button', { name: 'Response ' + receipt.number, exact: true }).click()
    await page.getByRole('tab', { name: 'Workflows', exact: true }).click()
    step = 'launch the approval workflow'
    await page.getByRole('combobox', { name: 'Choose a workflow' }).click()
    await page.getByRole('option', { name: 'Team approval', exact: true }).click()
    await page.getByRole('button', { name: 'Start workflow', exact: true }).click()
    await expect.poll(async () => {
      const tasks = await page.request.get(new URL('/api/v1/tasks?mine=true&status=open', origin).href)
      return tasks.ok() ? (await tasks.json()).items.length : tasks.status()
    }, { timeout: 15_000 }).toBe(1)
    await page.getByRole('dialog', { name: 'Response ' + receipt.number, exact: true })
      .getByRole('button', { name: 'Close', exact: true }).click()
    step = 'receive the unread badge without refreshing the page'
    await expect(page.getByRole('button', { name: /^Notifications, 1 unread$/u })).toBeVisible({ timeout: 15_000 })
    if (mailbox) {
      step = 'receive the opted-in member notification over SMTP'
      let emailedTask
      await expect.poll(async () => {
        const { messages } = await (await fetch(new URL('/api/v1/messages', mailbox), { signal: AbortSignal.timeout(3_000) })).json()
        const assigned = messages.find(message => message.Subject === 'A workflow task was assigned to you')
        if (!assigned) return false
        const { Text } = await (await fetch(new URL('/api/v1/message/' + encodeURIComponent(assigned.ID), mailbox), { signal: AbortSignal.timeout(3_000) })).json()
        expect(Text).not.toContain('Fixture response')
        const link = Text.split(/\r?\n/u).find(line => line.startsWith(origin + '/admin/forms/' + form.id + '/submissions?response='))
        if (!link) return false
        const url = new URL(link)
        if (url.searchParams.get('organization') !== tenant.id || !/^wft_[0-9A-HJKMNP-TV-Z]{26}$/u.test(url.searchParams.get('task') ?? '')) return false
        emailedTask = url.href
        return true
      }, { timeout: 20_000 }).toBe(true)
      step = 'open the member decision directly from the email'
      await page.goto(emailedTask)
      const taskDialog = page.getByRole('dialog', { name: 'Response ' + receipt.number, exact: true })
      await expect(taskDialog.getByRole('tab', { name: 'My tasks', exact: true })).toHaveAttribute('aria-selected', 'true')
      await expect(taskDialog.getByRole('combobox', { name: 'Decision', exact: true })).toBeFocused()
      await taskDialog.getByRole('button', { name: 'Close', exact: true }).click()
    }
    step = 'filter responses by an actual waiting step'
    await page.reload()
    const workflowStatus = page.getByRole('combobox', { name: 'Workflow status', exact: true })
    const waitingStep = page.getByRole('combobox', { name: 'Waiting step', exact: true })
    const responseRow = page.getByRole('button', { name: 'Response ' + receipt.number, exact: true })
    await workflowStatus.click()
    await page.getByRole('option', { name: 'Waiting', exact: true }).click()
    await waitingStep.click()
    await page.getByRole('option', { name: 'Approve request · Team approval', exact: true }).click()
    await expect(responseRow).toBeVisible()
    await workflowStatus.click()
    await page.getByRole('option', { name: 'Completed', exact: true }).click()
    await expect(responseRow).toHaveCount(0)
    step = 'reset the workflow and waiting step filters'
    await workflowStatus.click()
    await page.getByRole('option', { name: 'All statuses', exact: true }).click()
    await waitingStep.click()
    await page.getByRole('option', { name: 'Any step', exact: true }).click()
    await expect(responseRow).toBeVisible()
    step = 'read the assignment notification'
    await expect.poll(async () => {
      const result = await page.request.get(new URL('/api/v1/notifications', origin).href)
      return result.ok() ? (await result.json()).unread : result.status()
    }, { timeout: 15_000 }).toBe(1)
    await page.getByRole('button', { name: /^Notifications/u }).click()
    await page.getByRole('link', { name: 'A workflow task was assigned to you', exact: true }).waitFor()
    step = 'change account notification preferences'
    const channel = page.getByRole('switch', { name: 'In-app task notifications', exact: true })
    await expect(channel).toBeChecked()
    await channel.click()
    await expect(channel).not.toBeChecked()
    await channel.click()
    await expect(channel).toBeChecked()

    await page.getByRole('button', { name: 'Mark read', exact: true }).click()
    await expect.poll(async () => {
      const result = await page.request.get(new URL('/api/v1/notifications', origin).href)
      return result.ok() ? (await result.json()).unread : result.status()
    }, { timeout: 15_000 }).toBe(0)
    await page.keyboard.press('Escape')
    step = 'open the assigned response from the organization task inbox'
    await page.getByRole('link', { name: 'My tasks', exact: true }).click()
    await page.getByRole('heading', { name: 'My tasks', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Workflow fixture form · Response ' + receipt.number, exact: true }).waitFor()
    await page.getByRole('combobox', { name: 'Form', exact: true }).click()
    await page.getByRole('option', { name: 'Workflow fixture form', exact: true }).click()
    const taskDeadline = page.getByRole('combobox', { name: 'Deadline', exact: true })
    await taskDeadline.click()
    await page.getByRole('option', { name: 'No deadline', exact: true }).click()
    step = 'confirm the deadline filter excludes a scheduled task'
    await page.getByText('No tasks match these filters.', { exact: true }).waitFor()
    await taskDeadline.click()
    step = 'find the scheduled task within the next 24 hours'
    await page.getByRole('option', { name: 'Next 24 hours', exact: true }).click()
    await page.getByRole('link', { name: 'Workflow fixture form · Response ' + receipt.number, exact: true }).click()
    await page.getByRole('dialog', { name: 'Response ' + receipt.number, exact: true }).waitFor()
    step = 'complete the member task'
    await page.getByRole('tab', { name: 'My tasks', exact: true }).click()
    await page.getByRole('heading', { name: 'Approve request', exact: true }).waitFor()
    step = 'reject stale or out-of-scope edits without closing the task'
    const tasksDocument = await (await page.request.get(new URL('/api/v1/tasks?mine=true&status=open', origin).href)).json()
    expect(tasksDocument.items[0].editableKeys).toEqual(['reply_note'])
    const taskPath = '/api/v1/tasks/' + tasksDocument.items[0].id + '/complete'
    const editContext = await page.request.get(new URL(responsePath + '/edit-context', origin).href)
    const completeWithEdit = (values, tag) => page.request.post(new URL(taskPath, origin).href, {
      data: { decision: 'approved', values }, headers: { 'X-WF-CSRF': csrf, 'If-Match': tag },
    })
    expect((await completeWithEdit({ request_title: 'Outside scope' }, editContext.headers().etag)).status()).toBe(422)
    expect((await completeWithEdit({ reply_note: 'Stale edit' }, '"' + '0'.repeat(64) + '"')).status()).toBe(409)
    expect((await completeWithEdit({ reply_note: '' }, editContext.headers().etag)).status()).toBe(422)
    await page.getByRole('button', { name: 'Edit response fields', exact: true }).click()
    await expect(page.getByRole('textbox', { name: 'Request title', exact: true })).not.toBeEditable()
    await page.getByRole('textbox', { name: 'Reply note', exact: true }).fill('Reviewed note')
    await page.getByRole('combobox', { name: 'Decision', exact: true }).click()
    await page.getByRole('option', { name: 'Approve', exact: true }).click()
    await page.getByRole('button', { name: 'Submit decision', exact: true }).click()
    await page.getByText('Decision saved.', { exact: true }).waitFor()
    await expect.poll(async () => {
      const result = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
      return result.ok() ? (await result.json()).runs.find(run => run.name === 'Team approval')?.status : result.status()
    }, { timeout: 15_000 }).toBe('completed')
    const completedResponse = await (await page.request.get(new URL(responsePath, origin).href)).json()
    expect(completedResponse.status).toBe('closed')
    expect(completedResponse.values).toMatchObject({ request_title: 'Fixture response', reply_note: 'Reviewed note' })
    step = 'read the completed approval timeline'
    await page.getByRole('tab', { name: 'Workflows', exact: true }).click()
    const runRow = page.getByRole('listitem').filter({ hasText: 'Team approval' })
    await runRow.getByRole('button', { name: 'Timeline', exact: true }).click()
    const timeline = page.getByRole('dialog', { name: 'Team approval timeline', exact: true })
    await expect(timeline.getByText('Approve request', { exact: true })).toBeVisible()
    await timeline.getByRole('button', { name: 'Close', exact: true }).click()
    step = 'cancel a waiting approval after explicit confirmation'
    await page.getByRole('tab', { name: 'Workflows', exact: true }).click()
    await page.getByRole('combobox', { name: 'Choose a workflow' }).click()
    await page.getByRole('option', { name: 'Team approval', exact: true }).click()
    await page.getByRole('button', { name: 'Start workflow', exact: true }).click()
    await expect.poll(async () => {
      const result = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
      return result.ok() ? (await result.json()).runs[0]?.status : result.status()
    }, { timeout: 15_000 }).toBe('waiting')
    await page.getByRole('button', { name: 'Refresh runs', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel run', exact: true }).click()
    const cancellation = page.getByRole('dialog', { name: 'Cancel Team approval?', exact: true })
    await cancellation.getByRole('button', { name: 'Cancel run', exact: true }).click()
    await expect.poll(async () => {
      const result = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
      return result.ok() ? (await result.json()).runs[0]?.status : result.status()
    }, { timeout: 15_000 }).toBe('cancelled')
    await page.getByRole('button', { name: 'Refresh runs', exact: true }).click()
    await page.getByText('Cancelled', { exact: true }).waitFor()
    if (mailbox) {
      step = 'publish a workflow for an outside email approver'
      const recipient = 'external-approval@example.test'
      const collection = '/api/v1/forms/' + form.id + '/workflows'
      const draft = await page.request.post(new URL(collection, origin).href, {
        data: { name: 'External approval fixture' }, headers: { 'X-WF-CSRF': csrf },
      })
      expect(draft.status()).toBe(201)
      const created = await draft.json()
      const path = collection + '/' + created.id
      const updated = await page.request.put(new URL(path, origin).href, {
        data: { name: 'External approval fixture', draft: {
          version: 1, start: 'st_outside', trigger: { kind: 'manual' },
          steps: { st_outside: { id: 'st_outside', type: 'workflow-core-steps/approval', name: { en: 'Review expense' },
            config: { assignees: [{ kind: 'email', email: recipient }], mode: 'any', requireComment: 'never', allowDelegate: false, summaryKeys: ['request_title'] },
            transitions: [{ on: '*', to: '$end' }] } },
          settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
        } }, headers: { 'X-WF-CSRF': csrf, 'If-Match': draft.headers().etag },
      })
      expect(updated.status()).toBe(200)
      await post(path + '/publish', {}, { 'If-Match': updated.headers().etag })
      const run = await post(responsePath + '/workflow-runs', { workflowId: created.id })
      step = 'receive the private approval link over SMTP'
      let approvalPath
      await expect.poll(async () => {
        const { messages } = await (await fetch(new URL('/api/v1/messages', mailbox), { signal: AbortSignal.timeout(3_000) })).json()
        const message = messages.find(candidate => candidate.To.some(address => address.Address === recipient))
        if (!message) return false
        const { Text } = await (await fetch(new URL('/api/v1/message/' + encodeURIComponent(message.ID), mailbox),
          { signal: AbortSignal.timeout(3_000) })).json()
        expect(Text).not.toContain('Reviewed note')
        expect(Text).not.toContain('Fixture response')
        approvalPath = Text.match(/\/a\/review\?d=approved#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}/u)?.[0]
        return typeof approvalPath === 'string'
      }, { timeout: 20_000 }).toBe(true)
      step = 'approve as an outside visitor using the mailed link'
      const visitor = await browser.newPage({ locale: 'en-US' })
      try {
        const approvalUrl = new URL(approvalPath, origin)
        const read = visitor.waitForRequest(request => new URL(request.url()).pathname === '/api/public/v1/workflow-action')
        const opened = await visitor.goto(approvalUrl.href)
        expect(opened?.url()).toBe(new URL('/a/review?d=approved', origin).href)
        const request = await read
        expect(request.url()).toBe(new URL('/api/public/v1/workflow-action', origin).href)
        expect((await request.allHeaders()).authorization === 'Bearer ' + approvalUrl.hash.slice(1)).toBe(true)
        await expect(visitor.getByRole('heading', { name: 'Review expense', exact: true })).toBeVisible()
        await expect(visitor.getByRole('region', { name: 'Response summary', exact: true }).getByText('Fixture response', { exact: true })).toBeVisible()
        await expect(visitor.getByRole('combobox', { name: 'Decision', exact: true })).toHaveText('Approve')
        const before = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
        expect((await before.json()).runs.find(entry => entry.id === run.id)?.status).toBe('waiting')
        await visitor.getByRole('button', { name: 'Submit decision', exact: true }).click()
        await expect(visitor.getByRole('status')).toHaveText('Decision submitted.')
        await expect.poll(async () => {
          const result = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
          return (await result.json()).runs.find(entry => entry.id === run.id)?.status
        }, { timeout: 15_000 }).toBe('completed')
      } finally { await visitor.close() }
    }
    step = 'read the completed task in the organization history'
    await page.goto(new URL('/admin/tasks', origin).href)
    await page.getByRole('button', { name: 'Completed', exact: true }).click()
    await page.getByRole('heading', { name: 'Approve request', exact: true }).waitFor()
    await expect(page.getByRole('button', { name: 'Submit decision', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Workflow fixture form · Response ' + receipt.number, exact: true })).toBeVisible()
    step = 'publish a six-step parallel workflow using the designer'
    await page.goto(new URL('/admin/forms/' + form.id + '/workflows', origin).href)
    await page.getByRole('button', { name: 'New workflow', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Parallel intake')
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    for (const [type, name] of [
      ['Condition', 'Check request'], ['Parallel branches', 'Start reviews'], ['Wait', 'Wait for finance'],
      ['Wait', 'Wait for operations'], ['Join branches', 'Join reviews'], ['Set status', 'Finish review'],
    ]) {
      await page.getByRole('button', { name: 'Add step', exact: true }).click()
      await palette.getByRole('combobox', { name: 'Step type' }).click()
      await page.getByRole('option', { name: type, exact: true }).click()
      await palette.getByRole('button', { name: 'Add step', exact: true }).click()
      await page.getByRole('textbox', { name: 'Step name' }).fill(name)
    }
    const graph = page.getByRole('region', { name: 'Workflow graph', exact: true })
    const selectStep = name => graph.getByRole('button', { name: new RegExp('^' + name, 'u') }).click()
    const connection = async (result, target, condition) => {
      await page.getByRole('button', { name: 'Add connection', exact: true }).click()
      const row = page.getByRole('group', { name: /^Connection \d+$/u }).last()
      await row.getByRole('textbox', { name: 'Result', exact: true }).fill(result)
      await row.getByRole('combobox', { name: 'Continue to', exact: true }).click()
      await page.getByRole('option', { name: target, exact: true }).click()
      if (condition) await row.getByRole('textbox', { name: 'Condition (optional)', exact: true }).fill(condition)
    }
    const selectBranches = async stepName => {
      await selectStep(stepName)
      await page.getByRole('button', { name: 'Branches', exact: true }).click()
      for (const branch of ['Wait for finance', 'Wait for operations']) {
        await page.getByRole('menuitemcheckbox', { name: branch, exact: true }).click()
      }
      await page.keyboard.press('Escape')
    }
    await selectStep('Check request')
    await connection('true', 'Start reviews', 'request_title == "Fixture response"')
    await connection('false', 'Finish')
    await selectBranches('Start reviews')
    await selectStep('Wait for finance')
    await connection('done', 'Join reviews')
    await selectStep('Wait for operations')
    await connection('done', 'Join reviews')
    await selectBranches('Join reviews')
    await connection('done', 'Finish review')
    await selectStep('Finish review')
    await page.getByRole('combobox', { name: 'New response status', exact: true }).click()
    await page.getByRole('option', { name: 'In review', exact: true }).click()
    await connection('done', 'Finish')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Version 1 published', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Version history', exact: true }).click()
    const parallelHistory = page.getByRole('dialog', { name: 'Workflow version history', exact: true })
    const publishedGraph = parallelHistory.getByRole('region', { name: 'Workflow graph', exact: true })
    await expect(publishedGraph.getByRole('button')).toHaveCount(6)
    step = 'close workflow version history before simulation'
    await page.keyboard.press('Escape')
    await expect(parallelHistory).toBeHidden()
    step = 'open the published workflow simulator'
    await page.getByRole('button', { name: 'Simulate workflow', exact: true }).click()
    const simulator = page.getByRole('dialog', { name: 'Simulate workflow', exact: true })
    step = 'select the sample response for workflow simulation'
    const sample = simulator.getByRole('combobox', { name: 'Sample response', exact: true })
    const responseLabel = 'Response ' + receipt.number
    await sample.click()
    await page.getByRole('option', { name: responseLabel, exact: true }).click()
    await expect(sample).toHaveText(responseLabel)
    const simulationPath = `/api/v1/forms/${form.id}/workflow-simulation`
    const runSimulation = async name => {
      const [response] = await Promise.all([
        page.waitForResponse(item => item.request().method() === 'POST' && new URL(item.url()).pathname === simulationPath),
        simulator.getByRole('button', { name, exact: true }).click(),
      ])
      expect(response.status()).toBe(200)
      return response.json()
    }
    step = 'run the workflow simulation to the waiting branches'
    const paused = await runSimulation('Run simulation')
    expect(paused.active).toHaveLength(2)
    expect(paused.nextAt).toEqual(expect.any(String))
    step = 'show the waiting branch in the workflow simulation timeline'
    await expect(simulator.getByText('Wait for finance', { exact: true })).toBeVisible()
    step = 'advance the workflow simulation to the next virtual event'
    const finished = await runSimulation('Advance to next event')
    expect(finished.outcome).toBe('completed')
    expect(finished.active).toEqual([])
    step = 'show the simulated response update in the timeline'
    await expect(simulator.getByText('Simulated response update · Finish review', { exact: true })).toBeVisible()
    step = 'verify workflow simulation created no live run'
    const runsResponse = await page.request.get(new URL(responsePath + '/workflow-runs', origin).href)
    expect(runsResponse.status()).toBe(200)
    const actualRuns = await runsResponse.json()
    expect(actualRuns.runs.some(run => run.name === 'Parallel intake')).toBe(false)
    await simulator.getByRole('button', { name: 'Close', exact: true }).click()
    step = 'simulate a webhook and verify no live workflow starts'
    const testClock = '2026-03-20T08:00:00.000Z'
    const simulatedWebhook = await post('/api/v1/forms/' + form.id + '/workflow-simulation', {
      values: {}, startedAt: testClock, until: testClock, autoApprove: false,
      definition: { version: 1, start: 'st_callback', trigger: { kind: 'manual' },
        settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
        steps: { st_callback: { id: 'st_callback', name: { en: 'Callback' }, type: 'workflow-core-steps/webhook',
          config: { url: 'https://workflow-simulation.invalid/callback' }, transitions: [{ on: '*', to: '$end' }] } },
      },
    })
    expect(simulatedWebhook).toMatchObject({ outcome: 'completed', effects: [{ kind: 'webhook', stepId: 'st_callback' }] })
    step = 'choose a registered webhook in the packaged designer'
    const { webhook } = await post('/api/v1/webhooks', { name: 'Workflow fixture callback',
      url: 'https://workflow-simulation.invalid/callback', events: ['file.rejected'], formIds: [form.id] })
    const webhookPath = new URL('/api/v1/webhooks/' + webhook.id, origin).href
    const savedWebhook = await page.request.get(webhookPath)
    const enabled = await page.request.patch(webhookPath, { data: { status: 'active' },
      headers: { 'X-WF-CSRF': csrf, 'If-Match': savedWebhook.headers().etag } })
    expect(enabled.status()).toBe(200)
    await page.goto(new URL('/admin/forms/' + form.id + '/workflows', origin).href)
    await page.getByRole('button', { name: 'New workflow', exact: true }).click()
    await page.getByRole('textbox', { name: 'Workflow name' }).fill('Registered callback')
    await page.getByRole('button', { name: 'Create draft', exact: true }).click()
    await page.getByRole('link', { name: 'Registered callback, Draft', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add step', exact: true }).click()
    await palette.getByRole('combobox', { name: 'Step type' }).click()
    await page.getByRole('option', { name: 'Send webhook', exact: true }).click()
    await palette.getByRole('button', { name: 'Add step', exact: true }).click()
    await page.getByRole('combobox', { name: 'Webhook destination', exact: true }).click()
    await page.getByRole('option', { name: 'Workflow fixture callback', exact: true }).click()
    await page.getByRole('button', { name: 'Webhook fields', exact: true }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Request title', exact: true }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Add connection', exact: true }).click()
    await page.getByRole('textbox', { name: 'Result', exact: true }).fill('*')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await page.getByText('Draft saved', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Publish workflow', exact: true }).click()
    await page.getByText('Version 1 published', { exact: true }).waitFor()
    step = 'publish and run an in-app notification step'
    const noticeWorkflow = await post('/api/v1/forms/' + form.id + '/workflows', { name: 'Notify response reviewers' })
    const noticeWorkflowPath = '/api/v1/forms/' + form.id + '/workflows/' + noticeWorkflow.id
    const savedNotice = await page.request.get(new URL(noticeWorkflowPath, origin).href)
    const updatedNotice = await page.request.put(new URL(noticeWorkflowPath, origin).href, {
      data: { name: 'Notify response reviewers', draft: {
        version: 1, start: 'st_notify', trigger: { kind: 'manual' },
        steps: { st_notify: { id: 'st_notify', name: { en: 'Notify reviewers' }, type: 'workflow-core-steps/notify',
          config: { channel: 'in-app', template: 'workflow', recipients: [{ kind: 'user', userId: profile.user.id }] },
          transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      } }, headers: { 'X-WF-CSRF': csrf, 'If-Match': savedNotice.headers().etag },
    })
    expect(updatedNotice.status()).toBe(200)
    await post(noticeWorkflowPath + '/publish', {}, { 'If-Match': updatedNotice.headers().etag })
    step = 'read the in-app notice from the worker and notification menu'
    const noticeRun = await post(responsePath + '/workflow-runs', { workflowId: noticeWorkflow.id })
    await expect.poll(async () => {
      const result = await page.request.get(new URL('/api/v1/notifications', origin).href)
      return result.ok() && (await result.json()).items.some(item => item.kind === 'workflow_notice' && item.target.runId === noticeRun.id)
    }, { timeout: 15_000 }).toBe(true)
    await page.getByRole('button', { name: /^Notifications/u }).click()
    await expect(page.getByRole('link', { name: 'A workflow shared a response with you', exact: true })).toBeVisible()
    if (mailbox) {
      step = 'run a notice step that emails an opted-in teammate'
      const mailWorkflow = await post('/api/v1/forms/' + form.id + '/workflows', { name: 'Email reviewers fixture' })
      const mailWorkflowPath = '/api/v1/forms/' + form.id + '/workflows/' + mailWorkflow.id
      const savedMail = await page.request.get(new URL(mailWorkflowPath, origin).href)
      const updatedMail = await page.request.put(new URL(mailWorkflowPath, origin).href, {
        data: { name: 'Email reviewers fixture', draft: {
          version: 1, start: 'st_notify', trigger: { kind: 'manual' },
          steps: { st_notify: { id: 'st_notify', name: { en: 'Email reviewers' }, type: 'workflow-core-steps/notify',
            config: { channel: 'email', template: 'workflow', recipients: [{ kind: 'user', userId: profile.user.id }] },
            transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
        } }, headers: { 'X-WF-CSRF': csrf, 'If-Match': savedMail.headers().etag },
      })
      expect(updatedMail.status()).toBe(200)
      await post(mailWorkflowPath + '/publish', {}, { 'If-Match': updatedMail.headers().etag })
      await post(responsePath + '/workflow-runs', { workflowId: mailWorkflow.id })
      await expect.poll(async () => {
        const { messages } = await (await fetch(new URL('/api/v1/messages', mailbox), { signal: AbortSignal.timeout(3_000) })).json()
        const note = messages.find(message => message.Subject === 'A workflow shared a response with you')
        if (!note) return false
        const { Text } = await (await fetch(new URL('/api/v1/message/' + encodeURIComponent(note.ID), mailbox), { signal: AbortSignal.timeout(3_000) })).json()
        expect(Text).not.toContain('Fixture response')
        return Text.includes('/submissions?response=' + receipt.submissionId + '&organization=' + tenant.id)
      }, { timeout: 20_000 }).toBe(true)
    }
    step = 'validate that classification uses published form labels'
    const classificationWorkflow = await post('/api/v1/forms/' + form.id + '/workflows', { name: 'Classification label validation' })
    const classificationPath = '/api/v1/forms/' + form.id + '/workflows/' + classificationWorkflow.id
    const savedClassification = await page.request.get(new URL(classificationPath, origin).href)
    const updatedClassification = await page.request.put(new URL(classificationPath, origin).href, {
      data: { name: 'Classification label validation', draft: {
        version: 1, start: 'st_classify', trigger: { kind: 'manual' },
        steps: { st_classify: { id: 'st_classify', name: { en: 'Classify' }, type: 'workflow-core-steps/ai-classify',
          config: {}, transitions: [{ on: '*', to: '$end' }] } }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
      } }, headers: { 'X-WF-CSRF': csrf, 'If-Match': savedClassification.headers().etag },
    })
    expect(updatedClassification.status()).toBe(200)
    const missingLabels = await page.request.post(new URL(classificationPath + '/publish', origin).href, { data: {},
      headers: { 'X-WF-CSRF': csrf, 'If-Match': updatedClassification.headers().etag } })
    expect(missingLabels.status()).toBe(422)
    expect(await missingLabels.json()).toMatchObject({ issues: expect.arrayContaining([expect.objectContaining({ code: 'workflow.classification_labels_required' })]) })
    if (mailbox) {
      step = 'verify ten purchase requests with threshold routing and outside approval'
      await exercisePurchaseWorkflow({ page, browser, origin, mailbox, csrf, workspaceId: items[0].id, userId: profile.user.id,
        markStep: label => { step = label }, withDocuments: mode === '--browser-smtp-pdf',
      })
    }
    step = 'verify the organization audit chain in the management page'
    await page.goto(new URL('/admin/settings/audit', origin).href)
    await page.getByRole('button', { name: 'Verify integrity', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('Audit chain verified.')
    step = 'open a response link while a different organization is selected'
    const alternate = await post('/api/platform/v1/tenants', {
      slug: 'alternate-workflow-smoke', name: 'Alternate organization', planId: 'workflow-smoke', ownerUserId: profile.user.id,
    })
    await post('/api/v1/session/switch-tenant', { tenantId: alternate.id })
    const destination = new URL('/admin/forms/' + form.id + '/submissions', origin)
    destination.searchParams.set('response', receipt.submissionId)
    destination.searchParams.set('organization', tenant.id)
    destination.hash = 'response-details'
    await page.goto(destination.href)
    await expect(page.getByRole('heading', { name: 'Workflow test organization', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open this organization', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Response ' + receipt.number, exact: true })).toBeVisible()
    await expect(page).toHaveURL(destination.href)
    step = 'verify sign-out remains reachable in fullscreen management editors'
    const originalViewport = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    for (const path of [editorPath, editorPath + '/preview', '/admin/forms/' + form.id + '/documents',
      '/admin/forms/' + form.id + '/submissions/' + receipt.submissionId + '/edit']) {
      await page.goto(new URL(path, origin).href)
      const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
      await expect(signOut).toBeVisible()
      await signOut.click()
      const dialog = page.getByRole('alertdialog', { name: 'Sign out of WrongForm?' })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect((await page.request.get(new URL('/api/v1/me', origin).href)).status()).toBe(200)
    }
    if (originalViewport) await page.setViewportSize(originalViewport)
    await page.goto(new URL(platformPath, origin).href)
    await page.getByRole('heading', { name: 'Platform tenants', exact: true }).waitFor()
  }
  if (mode === '--browser-passkey' && saved) {
    step = 'reject registration from another origin'
    const postResponse = path => page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === path)
    const csrf = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_csrf')?.value
    const denied = await page.request.post(new URL('/api/v1/me/passkeys/options', origin).href,
      { headers: { Origin: 'https://other.example.test', 'X-WF-CSRF': csrf } })
    expect(denied.status()).toBe(403)

    await page.goto(new URL('/admin/account/security', origin).href)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    async function addDevice(transport) {
      return (await cdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: true,
          isUserVerified: true, automaticPresenceSimulation: true },
      })).authenticatorId
    }
    async function signOutAndOpen(target) {
      await page.getByRole('banner').getByRole('button', { name: /@/ }).click()
      await Promise.all([
        page.waitForURL(url => url.pathname === '/admin/login'),
        page.getByRole('button', { name: 'Sign out', exact: true }).click(),
      ])
      await page.goto(target)
    }
    let revokedDeviceCredential
    let backupDevice
    step = 'add two passkeys from the account security page'
    for (const [label, transport] of [['Work laptop', 'internal'], ['Backup key', 'usb']]) {
      const authenticatorId = await addDevice(transport)
      await page.getByRole('textbox', { name: 'Passkey name' }).fill(label)
      const options = postResponse('/api/v1/me/passkeys/options')
      const registration = postResponse('/api/v1/me/passkeys')
      await page.getByRole('button', { name: 'Add passkey' }).click()
      expect((await options).status()).toBe(200)
      expect((await registration).status()).toBe(201)
      await expect(page.getByText(label, { exact: true })).toBeVisible()
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId })
      expect(credentials).toHaveLength(1)
      if (transport === 'internal') {
        revokedDeviceCredential = credentials[0]
        await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId })
      } else {
        backupDevice = authenticatorId
      }
    }

    step = 'revoke only the selected account passkey'
    await page.getByRole('listitem').filter({ hasText: 'Work laptop' }).getByRole('button', { name: 'Revoke passkey' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke passkey' }).click()
    await expect(page.getByText('Work laptop', { exact: true })).toHaveCount(0)
    await expect(page.getByText('Backup key', { exact: true })).toBeVisible()
    const listed = await page.request.get(new URL('/api/v1/me/passkeys', origin).href)
    expect(listed.status()).toBe(200)
    expect(listed.headers()['cache-control']).toBe('no-store')
    const inventory = await listed.json()
    expect(inventory.origin).toBe(origin)
    expect(inventory.keys).toEqual([{ id: expect.stringMatching(/^pky_/), label: 'Backup key', createdAt: expect.any(String), lastUsedAt: null }])

    step = 'sign in with a discoverable passkey and enforce existing MFA'
    const signInPage = new URL(platformPath, origin).href
    await signOutAndOpen(signInPage)
    const signInOptions = postResponse('/api/v1/auth/passkey/options')
    const signIn = postResponse('/api/v1/auth/passkey')
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
    expect((await signInOptions).status()).toBe(200)
    const signed = await signIn
    expect(signed.status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
    const primaryChallenge = new URL(page.url()).searchParams.get('challengeId')
    const passkeyAgain = await page.request.get(new URL('/api/v1/auth/mfa/passkey?' + new URLSearchParams({ challengeId: primaryChallenge }), origin).href)
    expect(passkeyAgain.status()).toBe(200)
    expect(await passkeyAgain.json()).toEqual({ available: false })
    const anonymousUntilMfa = await page.request.get(new URL('/api/v1/me', origin).href)
    expect(anonymousUntilMfa.status()).toBe(401)
    const repeated = await page.request.post(new URL('/api/v1/auth/passkey', origin).href,
      { headers: { Origin: origin }, data: signed.request().postDataJSON() })
    expect(repeated.status()).toBe(401)
    if (!saved.recoveryCode) throw new Error('Missing fixture recovery code')
    await page.getByLabel('Verification code').fill(saved.recoveryCode)
    await page.getByRole('button', { name: 'Verify', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Platform tenants', exact: true })).toBeVisible()

    step = 'open a fresh password session for passkey MFA'
    await signOutAndOpen(signInPage)
    await page.getByLabel('Email address').fill(email)
    await page.getByLabel(/^Password\b/u).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
    step = 'read passkey MFA availability for the password session'
    const challengeId = new URL(page.url()).searchParams.get('challengeId')
    const secondFactor = await page.request.get(new URL('/api/v1/auth/mfa/passkey?' + new URLSearchParams({ challengeId }), origin).href)
    expect(secondFactor.status()).toBe(200)
    expect(await secondFactor.json()).toEqual({ available: true })
    step = 'verify the second factor and rotate the password session'
    const pendingCookie = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_session')?.value
    const mfaOptions = postResponse('/api/v1/auth/mfa/passkey/options')
    const verification = postResponse('/api/v1/auth/mfa/passkey')
    await page.getByRole('button', { name: 'Verify with a passkey' }).click()
    expect((await mfaOptions).status()).toBe(200)
    const verified = await verification
    step = `verify that the second factor response succeeded (received ${verified.status()})`
    expect(verified.status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Platform tenants', exact: true })).toBeVisible()
    const verifiedCookie = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_session')?.value
    expect(verifiedCookie).toBeTruthy()
    expect(verifiedCookie).not.toBe(pendingCookie)

    step = 'sign in from a second browser context'
    if (!backupDevice) throw new Error('Missing backup device')
    const { credentials: [backupCredential] } = await cdp.send('WebAuthn.getCredentials', { authenticatorId: backupDevice })
    if (!backupCredential) throw new Error('Missing backup credential')
    const second = await browser.newContext({ locale: 'en-US', userAgent: 'Mozilla/5.0 (Android 13) Firefox/130.0' })
    try {
      const secondPage = await second.newPage()
      secondPage.setDefaultTimeout(15_000)
      const secondCdp = await second.newCDPSession(secondPage)
      await secondCdp.send('WebAuthn.enable')
      const { authenticatorId } = await secondCdp.send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'usb', hasResidentKey: true, hasUserVerification: true,
          isUserVerified: true, automaticPresenceSimulation: true },
      })
      await secondCdp.send('WebAuthn.addCredential', { authenticatorId, credential: backupCredential })
      await secondPage.goto(signInPage)
      await secondPage.getByLabel('Email address').fill(email)
      await secondPage.getByLabel(/^Password\b/u).fill(password)
      await secondPage.getByRole('button', { name: 'Sign in', exact: true }).click()
      await expect(secondPage.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
      await secondPage.getByRole('button', { name: 'Verify with a passkey' }).click()
      await expect(secondPage.getByRole('heading', { name: 'Platform tenants', exact: true })).toBeVisible()
      const profile = new URL('/api/v1/me', origin).href
      expect((await secondPage.request.get(profile)).status()).toBe(200)
      step = 'close the second browser session from account security'
      await page.goto(new URL('/admin/account/security', origin).href)
      const devices = page.getByRole('region', { name: 'Signed-in devices' })
      await expect(devices.getByText('This device')).toBeVisible()
      const secondarySession = devices.getByRole('listitem').filter({ hasText: 'Firefox on Android' })
      await secondarySession.getByRole('button', { name: 'End session' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click()
      await expect(devices.getByText('Session ended.')).toBeVisible()
      await expect(secondarySession).toHaveCount(0)
      expect((await secondPage.request.get(profile)).status()).toBe(401)
      expect((await page.request.get(profile)).status()).toBe(200)
      process.stdout.write('Account session revocation from a second browser context passed.\n')

      step = 'sign out everywhere from account security'
      await secondPage.goto(signInPage)
      await secondPage.getByLabel('Email address').fill(email)
      await secondPage.getByLabel(/^Password\b/u).fill(password)
      await secondPage.getByRole('button', { name: 'Sign in', exact: true }).click()
      await secondPage.getByRole('button', { name: 'Verify with a passkey' }).click()
      await expect(secondPage.getByRole('heading', { name: 'Platform tenants', exact: true })).toBeVisible()
      expect((await secondPage.request.get(profile)).status()).toBe(200)
      await page.reload()
      const endAll = devices.getByRole('button', { name: 'Sign out everywhere' })
      await endAll.click()
      await Promise.all([
        page.waitForURL(url => url.pathname === '/admin/login'),
        page.getByRole('alertdialog').getByRole('button', { name: 'Sign out everywhere' }).click(),
      ])
      expect((await page.request.get(profile)).status()).toBe(401)
      expect((await secondPage.request.get(profile)).status()).toBe(401)
      process.stdout.write('Signing out of every browser context from account security passed.\n')
    } finally { await second.close() }

    step = 'deny sign-in with the revoked passkey'
    if (!backupDevice || !revokedDeviceCredential) throw new Error('Missing virtual devices')
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: backupDevice })
    const revokedDevice = await addDevice('internal')
    await cdp.send('WebAuthn.addCredential', { authenticatorId: revokedDevice, credential: revokedDeviceCredential })
    await page.goto(signInPage)
    const rejectedSignIn = page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1/auth/passkey')
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
    expect((await rejectedSignIn).status()).toBe(401)
    expect((await page.request.get(new URL('/api/v1/me', origin).href)).status()).toBe(401)
    await cdp.detach()
    if (process.env.WRONGFORM_PASSKEY_REPORT) {
      writeFileSync(process.env.WRONGFORM_PASSKEY_REPORT, JSON.stringify(['packaged-passkey-contract']) + '\n')
    }
    process.stdout.write('Passkey registration, primary sign-in, second factor, replay and revocation smoke passed.\n')
  }
  if (mailbox && !saved) {
    step = 'sign out from the form editor and verify session revocation'
    if (!editorPath) throw new Error('Missing fixture form editor')
    await page.goto(new URL(editorPath, origin).href)
    await expect(page.getByRole('main', { name: 'Form editor', exact: true })).toBeVisible()
    step = 'open the same protected editor in a second tab'
    const sibling = await context.newPage()
    await sibling.goto(new URL(editorPath, origin).href)
    await expect(sibling.getByRole('main', { name: 'Form editor', exact: true })).toBeVisible()
    const session = (await page.context().cookies(origin)).find(cookie => cookie.name === '__Host-wf_session')
    if (!session) throw new Error('Missing administrator session')
    step = 'confirm sign-out in the first editor tab'
    await page.bringToFront()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await Promise.all([
      page.waitForURL(url => url.pathname === '/admin/login'),
      page.getByRole('alertdialog').getByRole('button', { name: 'Sign out', exact: true }).click(),
    ])
    step = 'close the protected editor in the other tab'
    await sibling.waitForURL(url => url.pathname === '/admin/login')
    await expect(sibling.getByRole('main', { name: 'Form editor', exact: true })).toHaveCount(0)
    await sibling.close()
    step = 'verify the signed-out session is rejected'
    const stale = await fetch(new URL('/api/v1/me', origin), {
      headers: { Cookie: `${session.name}=${session.value}` }, signal: AbortSignal.timeout(3_000),
    })
    if (stale.status !== 401) throw new Error('The previous session still grants access')
  }
  process.stdout.write(`Browser smoke ${phase} passed.\n`)
} catch {
  // Browser error traces can contain the values supplied to fill().
  throw new Error(`Browser smoke failed during ${step}`)
} finally {
  await browser.close()
}
