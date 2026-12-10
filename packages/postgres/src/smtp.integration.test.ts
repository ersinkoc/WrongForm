import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect, type APIRequestContext } from '@playwright/test'
import { createIdentitySessions, loadWrongformConfig, newId } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase, installAuthPlugins, magicInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { writeNotificationFixture } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const execute = promisify(execFile)
const smtp = { id: 'notify-smtp', package: '@wrongform/plugin-notify-smtp', version: '0.7.0', trust: 'core' } as const
const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' } as const
const mailList = v.object({ messages: v.array(v.object({
  ID: v.string(), Subject: v.string(), To: v.array(v.object({ Address: v.string() })),
})) })
const message = v.object({ Text: v.string(), HTML: v.string(), From: v.object({ Address: v.string() }) })
const identifier = v.object({ id: v.string() })
const limits = { members: 4, forms: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
const dbTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const authenticatedRelay = 'smtps://fixture.example.test:465'
const smtpPath = '/api/v1/tenant/notifications/smtp'
const smsTrace = v.object({ message: v.object({ to: v.string(), locale: v.string(), template: v.literal('form-verification-code'),
  data: v.object({ code: v.string().regex(/^[0-9]{6}$/u) }) }), tenantId: v.literal(null), config: v.object({ sender: v.string() }) })

async function verifyTenantSettings(request: APIRequestContext, base: string, csrf: string, localRelay: string) {
  const url = base + smtpPath
  const initial = await request.get(url)
  expect(initial.status()).toBe(200)
  expect(await initial.json()).toEqual({ mode: 'platform', relay: null, from: null, username: null, hasPassword: false })
  const revision = (response: typeof initial) => response.headers().etag ?? expect.unreachable('Missing SMTP settings revision')
  const patch = (data: object, version = revision(initial)) => request.patch(url, {
    headers: { 'X-WF-CSRF': csrf, 'If-Match': version }, data,
  })
  const tenant = { mode: 'tenant', relay: authenticatedRelay, from: 'tenant@example.test', username: 'fixture' }
  const password = 'SMTP route fixture password'
  expect((await patch({ ...tenant, relay: 'smtps://unapproved.example.test', password })).status()).toBe(422)
  expect((await patch({ ...tenant, relay: localRelay, password })).status()).toBe(422)
  const saved = await patch({ ...tenant, password })
  expect(saved.status()).toBe(200)
  expect(await saved.json()).toEqual({ ...tenant, hasPassword: true })
  expect(revision(saved)).not.toBe(revision(initial))
  expect((await patch({ mode: 'platform' })).status()).toBe(409)
  expect((await patch({ ...tenant, username: 'changed' }, revision(saved))).status()).toBe(422)
  const read = await request.get(url)
  expect(revision(read)).toBe(revision(saved))
  expect(await read.json()).toEqual({ ...tenant, hasPassword: true })
  const reset = await patch({ mode: 'platform' }, revision(saved))
  expect(reset.status()).toBe(200)
  expect(await reset.json()).toEqual({ ...tenant, mode: 'platform', hasPassword: true })
  const restored = await patch(tenant, revision(reset))
  expect(restored.status()).toBe(200)
  expect(await restored.json()).toEqual({ ...tenant, hasPassword: true })
  const anonymous = await patch({ mode: 'tenant', relay: localRelay, from: 'tenant@example.test' }, revision(restored))
  expect(anonymous.status()).toBe(200)
  expect(await anonymous.json()).toEqual({
    mode: 'tenant', relay: localRelay, from: 'tenant@example.test', username: null, hasPassword: false,
  })
}

async function docker(args: string[]) {
  const { stdout } = await execute('docker', args, { timeout: 25_000 })
  return stdout.trim()
}

dbTest.each(['deployment', 'setup'] as const)('delivers SMTP and configured phone verification before and after restart with %s settings', async source => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-smtp-'))
  let container: string | undefined
  try {
    const id = await docker(['run', '--rm', '-d', '-p', '127.0.0.1::1025', '-p', '127.0.0.1::8025', 'axllent/mailpit:v1.34.0'])
    container = id
    await vi.waitFor(() => docker(['exec', id, '/mailpit', 'readyz']), { timeout: 8_000, interval: 150 })
    const smtpAddress = await docker(['port', id, '1025/tcp'])
    const mailbox = 'http://' + await docker(['port', id, '8025/tcp'])
    await installAuthPlugins(directory, [magicInstallation])
    await symlink(fileURLToPath(new URL('../../../plugins/notify-smtp/', import.meta.url)), join(directory, 'node_modules', smtp.package), 'junction')
    await symlink(fileURLToPath(new URL('../../../plugins/core-fields/', import.meta.url)), join(directory, 'node_modules', fields.package), 'junction')
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [smtp.id]: { package: smtp.package, version: smtp.version, trust: smtp.trust, permissions: [] },
      [fields.id]: { package: fields.package, version: fields.version, trust: fields.trust, permissions: [] },
      [magicInstallation.id]: { package: magicInstallation.package, version: magicInstallation.version,
        trust: magicInstallation.trust, permissions: ['identity:magic-links', 'jobs', 'notify:send'] },
    } }))
    const { installation: sms, trace } = await writeNotificationFixture(directory, 'sms')
    const plugins = [smtp, magicInstallation, fields, sms]
    const smsSettings = { channel: sms.id + '/sms', config: { sender: 'WRONGFORM' } }
    const deliveredSms = async () => smsTrace.parse(JSON.parse((await readFile(trace, 'utf8')).trim().split('\n').at(-1) ?? 'null'))

    await withTestDatabase(async ({ pool, url }) => {
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const masterKey = Buffer.alloc(32, 73)
      const setupKey = Buffer.alloc(32, 19).toString('base64url')
      const smtpSettings = { url: 'smtp://' + smtpAddress, from: 'wrongform@example.test' }
      const deployment = source === 'deployment'
      await writeFile(join(directory, 'wrongform.config.ts'), `const config: object = ${JSON.stringify({
        publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url }, masterKey: masterKey.toString('base64'),
        storage: { default: 'local' }, plugins, security: { tenantSmtpRelays: [authenticatedRelay] },
        ...(deployment && { smtp: { from: smtpSettings.from } }),
      })}\nexport default config\n`)
      const config = await loadWrongformConfig({ directory, env: {
        WRONGFORM_SMS: JSON.stringify(smsSettings), ...(deployment && { WRONGFORM_SMTP_URL: smtpSettings.url }),
      } })
      function start(mode: 'api' | 'worker', port = 0) {
        const queue = new PostgresJobQueue(url, () => {})
        return startConfiguredServer({
          directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
          closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
          corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
          config: { ...config, mode },
          http: { hostname: '127.0.0.1', port, setupKeyDigest: createHash('sha256').update(setupKey).digest(),
            adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
            runtimeDirectory: fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)),
            browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
        })
      }
      let server = await start('api')
      let worker: Awaited<ReturnType<typeof start>> | undefined
      try {
        const port = server.address?.port ?? expect.unreachable('Missing listener')
        const base = `http://127.0.0.1:${port}`
        expect(await (await fetch(base + '/readyz')).json()).toEqual({ status: 'ready' })
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        worker = await start('worker')
        expect(await (await fetch(base + '/api/v1/setup?defaults=1')).json()).toEqual({
          required: true, publicUrl: config.publicUrl, ...(!deployment && { smtpSetupAvailable: true }),
        })
        expect(await (await fetch(base + '/api/v1/auth/providers')).json()).toEqual({ providers: deployment ? ['magic-link'] : [] })
        const post = (path: string, body: object, headers: Record<string, string>) => fetch(base + path, {
          method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        const operatorEmail = 'operator@example.test'
        expect((await post('/api/v1/setup', { email: operatorEmail, name: 'Operator', password: 'setup fixture password',
          publicUrl: base, ...(!deployment && { smtp: smtpSettings }) },
          { 'X-WF-Setup-Key': setupKey })).status).toBe(204)
        expect(await (await fetch(base + '/api/v1/auth/providers')).json()).toEqual({ providers: ['magic-link'] })
        expect((await fetch(base + smtpPath)).status).toBe(401)
        const [row] = await pool.query('SELECT id FROM core.users WHERE email = $1', [operatorEmail])
        const session = await createIdentitySessions(database, { masterKey }).issue(identifier.parse(row).id, { mfaSatisfied: true })
        const headers = { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken }
        expect((await post('/api/platform/v1/plans', { id: 'demo', name: 'Demo', limits }, headers)).status).toBe(201)
        const delivered = (owner: string, subject: string) => vi.waitFor(async () => {
          const list = mailList.parse(await (await fetch(mailbox + '/api/v1/messages')).json())
          const found = list.messages.find(mail => mail.Subject === subject && mail.To.some(entry => entry.Address === owner))
          if (!found) throw new Error('Waiting for the expected email')
          return message.parse(await (await fetch(mailbox + '/api/v1/message/' + encodeURIComponent(found.ID))).json())
        }, { timeout: 12_000, interval: 100 })
        const deliveredLink = async (owner: string, subject: string, pathPrefix: string) => {
          const email = await delivered(owner, subject)
          expect(email.From.Address).toBe(smtpSettings.from)
          const link = email.Text.split(/\r?\n/u).find(line => line.startsWith(base + pathPrefix))
          if (!link) throw new Error('The email does not contain the expected link')
          expect(email.HTML).toContain(`href="${link}"`)
          return link
        }

        const browser = await chromium.launch()
        async function verifyDelivery(phase: 'before' | 'after') {
          const owner = `owner-${phase}@example.test`
          const slug = `smtp-${phase}`
          const created = await post('/api/platform/v1/tenants', { name: 'SMTP Demo', slug, planId: 'demo', ownerEmail: owner }, headers)
          expect(created.status).toBe(201)
          const { id: tenantId } = identifier.parse(await created.json())
          await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true) ON CONFLICT (tenant_id, plugin_id) DO NOTHING',
            [tenantId, fields.id])
          const page = await browser.newPage({ locale: 'en-US' })
          try {
            await page.goto(await deliveredLink(owner, 'Your WrongForm invitation', '/admin/invitations/accept#'))
            await page.getByRole('button', { name: 'Accept invitation' }).click()
            await browserExpect(page.getByRole('heading', { name: 'Invitation accepted' })).toBeVisible()
            await page.goto(base + '/admin/login')
            await browserExpect(page.getByRole('heading', { name: 'Request a sign-in link' })).toBeVisible()
            await browserExpect(page.getByLabel('Password')).toHaveCount(0)
            await page.getByLabel('Email address').fill(owner)
            await page.getByRole('button', { name: 'Send link' }).click()
            await page.goto(await deliveredLink(owner, 'Your WrongForm sign-in link', '/api/v1/auth/magic-link/review#'))
            await page.getByRole('button', { name: 'Sign in', exact: true }).click()
            await browserExpect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
            expect(await (await page.request.get(base + '/api/v1/me')).json()).toMatchObject({ memberships: [{ tenantId, tenantSlug: slug }] })
            const { value: csrf } = (await page.context().cookies()).find(cookie => cookie.name === '__Host-wf_csrf') ?? expect.unreachable('Missing CSRF cookie')
            await verifyTenantSettings(page.request, base, csrf, smtpSettings.url)
            const options = v.object({ items: v.array(identifier) }).parse(await (await page.request.get(base + '/api/v1/forms/workspace-options')).json())
            const workspace = options.items[0] ?? expect.unreachable('Missing tenant workspace')
            const formResponse = await page.request.post(base + '/api/v1/forms', {
              headers: { 'X-WF-CSRF': csrf }, data: { title: 'Equipment request', workspaceId: workspace.id, from: { templateId: 'tpl_system_leave-request_en' } },
            })
            expect(formResponse.status()).toBe(201)
            const form = identifier.extend({ draftRev: v.number() }).parse(await formResponse.json())
            const recipient = `respondent-${phase}@example.test`
            const assigned = await page.request.post(base + '/api/v1/forms/' + form.id + '/links/bulk', {
              headers: { 'X-WF-CSRF': csrf, 'Idempotency-Key': 'mailpit-form-link' },
              data: { csv: 'email\n' + recipient, sendEmail: true },
            })
            expect(assigned.status()).toBe(201)
            const url = await deliveredLink(recipient, 'Your form link', '/l/')
            expect(await assigned.json()).toMatchObject({ items: [{ url, delivery: 'sent' }] })
            const formDraft = v.object({ schema: v.object({ pages: v.array(identifier) }) }).parse(
              await (await page.request.get(base + '/api/v1/forms/' + form.id + '/draft')).json())
            const firstPage = formDraft.schema.pages[0] ?? expect.unreachable('Missing draft page')
            const updated = await page.request.post(base + '/api/v1/forms/' + form.id + '/ops', {
              headers: { 'X-WF-CSRF': csrf, 'Idempotency-Key': 'mailpit-resume-settings' },
              data: { baseRev: form.draftRev, tx: { txId: 'smtp-resume', source: 'user', ops: [
                { opId: 'smtp-resume-0', op: { kind: 'form.set', path: ['settings', 'saveAndResume'],
                  value: { enabled: true, emailLink: true, ttlDays: 2 } } },
                { opId: 'smtp-resume-1', op: { kind: 'form.set', path: ['settings', 'verification'],
                  value: { email: { nodeKey: 'employee_email', requiredBeforeSubmit: true },
                    phone: { nodeKey: 'fixture_phone', requiredBeforeSubmit: true } } } },
                { opId: 'smtp-resume-2', op: { kind: 'node.insert', parent: { page: firstPage.id }, descendants: [], index: 0,
                  node: { id: newId('nd'), key: 'fixture_phone', kind: 'field', type: 'core-fields/phone', typeVersion: 1,
                    props: {}, label: { en: 'Phone' }, layout: { span: 12 } } } },
              ] } },
            })
            expect(updated.status()).toBe(200)
            const { rev } = v.object({ rev: v.number() }).parse(await updated.json())
            expect((await page.request.post(base + '/api/v1/forms/' + form.id + '/publish', {
              headers: { 'X-WF-CSRF': csrf, 'Idempotency-Key': 'mailpit-resume-publication' }, data: { expectedDraftRev: rev },
            })).status()).toBe(201)
            const api = '/api/public/v1/sessions'
            const started = await post(api, { link: { token: new URL(url).pathname.split('/').at(-1) } }, {})
            expect(started.status).toBe(201)
            const respondent = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: identifier }) }).parse(await started.json())
            const draft = { pageId: null, values: {} }
            const bearer = { Authorization: 'Bearer ' + respondent.sessionToken }
            const sessionPath = api + '/' + respondent.bootstrap.session.id
            expect((await fetch(base + sessionPath + '/draft', { method: 'PUT', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })).status).toBe(204)
            expect((await post(sessionPath + '/resume-link', { email: recipient }, bearer)).status).toBe(204)
            const resumeUrl = await deliveredLink(recipient, 'Your link to continue the form', '/r/review#')
            const respondentPage = await browser.newPage({ locale: 'en-US' })
            const resumedSession = await (async () => {
              try {
                const review = await respondentPage.goto(resumeUrl)
                expect(review?.status()).toBe(200)
                expect(review?.url()).toBe(base + '/r/review')
                const [resumed] = await Promise.all([
                  respondentPage.waitForResponse(response => response.url() === base + api + '/resume'),
                  respondentPage.getByRole('button', { name: 'Continue form', exact: true }).click(),
                ])
                expect(resumed.status()).toBe(200)
                return v.object({ sessionToken: v.string(), bootstrap: v.unknown() }).parse(await resumed.json())
              } finally { await respondentPage.close() }
            })()
            expect(resumedSession.bootstrap).toMatchObject({ session: respondent.bootstrap.session, draft })
            const currentBearer = { Authorization: 'Bearer ' + resumedSession.sessionToken }
            expect((await post(sessionPath + '/verify/email/start', { value: recipient }, currentBearer)).status).toBe(204)
            const verification = await delivered(recipient, 'Your form verification code')
            expect(verification.From.Address).toBe(smtpSettings.from)
            const code = verification.Text.split(/\r?\n/u).find(line => /^[0-9]{6}$/u.test(line))
            expect(verification.HTML).toContain(`<strong>${code}</strong>`)
            const confirmed = await post(sessionPath + '/verify/email/check', { code }, currentBearer)
            expect(confirmed.status).toBe(200)
            expect(await confirmed.json()).toEqual({ fieldKey: 'employee_email', value: recipient, verified: { email: recipient } })
            const rejected = await post(sessionPath + '/verify/phone/start', { value: '+12025550147' }, currentBearer)
            expect(rejected.status).toBe(503)
            expect(await rejected.text()).not.toContain('Private provider rejection')
            const discarded = await deliveredSms()
            expect((await post(sessionPath + '/verify/phone/check', { code: discarded.message.data.code }, currentBearer)).status).toBe(422)
            const phone = '+12025550146'
            expect((await post(sessionPath + '/verify/phone/start', { value: phone }, currentBearer)).status).toBe(204)
            const smsResult = await deliveredSms()
            expect(smsResult).toMatchObject({ tenantId: null, config: smsSettings.config, message: { to: phone } })
            const phoneCheck = await post(sessionPath + '/verify/phone/check', { code: smsResult.message.data.code }, currentBearer)
            expect(phoneCheck.status).toBe(200)
            expect(await phoneCheck.json()).toEqual({ fieldKey: 'fixture_phone', value: phone, verified: { email: recipient, phone } })
          } finally { await page.close() }
        }
        try {
          await verifyDelivery('before')
          await server.stop()
          await worker.stop()
          server = await start('api', port)
          worker = await start('worker')
          await verifyDelivery('after')
        } finally { await browser.close() }
      } finally {
        try { await worker?.stop() } finally { await server.stop() }
      }
    })
  } finally {
    try { if (container) await docker(['stop', '-t', '1', container]) }
    finally { await rm(directory, { recursive: true, force: true }) }
  }
}, 60_000)
