import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createIdentitySessions, loadWrongformConfig } from '@wrongform/kernel'
import { sessionCookies, startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase, installAuthPlugins, magicInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const execute = promisify(execFile)
const smtp = { id: 'notify-smtp', package: '@wrongform/plugin-notify-smtp', version: '0.1.0', trust: 'core' } as const
const mailList = v.object({ messages: v.array(v.object({
  ID: v.string(), Subject: v.string(), To: v.array(v.object({ Address: v.string() })),
})) })
const message = v.object({ Text: v.string(), HTML: v.string() })
const identifier = v.object({ id: v.string() })
const limits = { members: 4, forms: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
const dbTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')

async function docker(args: string[]) {
  const { stdout } = await execute('docker', args, { timeout: 25_000 })
  return stdout.trim()
}

dbTest.each(['deployment', 'setup'] as const)('delivers SMTP invitations and sign-in links with %s settings', async source => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-smtp-'))
  let container: string | undefined
  try {
    const id = await docker(['run', '--rm', '-d', '-p', '127.0.0.1::1025', '-p', '127.0.0.1::8025', 'axllent/mailpit:v1.34.0'])
    container = id
    await vi.waitFor(() => docker(['exec', id, '/mailpit', 'readyz']), { timeout: 8_000, interval: 150 })
    const smtpAddress = await docker(['port', id, '1025/tcp'])
    const mailbox = 'http://' + await docker(['port', id, '8025/tcp'])
    const plugins = [smtp, magicInstallation]
    await installAuthPlugins(directory, [magicInstallation])
    await symlink(fileURLToPath(new URL('../../../plugins/notify-smtp/', import.meta.url)), join(directory, 'node_modules', smtp.package), 'junction')
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [smtp.id]: { package: smtp.package, version: smtp.version, trust: smtp.trust, permissions: [] },
      [magicInstallation.id]: { package: magicInstallation.package, version: magicInstallation.version,
        trust: magicInstallation.trust, permissions: ['identity:magic-links', 'jobs', 'notify:send'] },
    } }))

    await withTestDatabase(async ({ pool, url }) => {
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const masterKey = Buffer.alloc(32, 73)
      const setupKey = Buffer.alloc(32, 19).toString('base64url')
      const smtpSettings = { url: 'smtp://' + smtpAddress, from: 'wrongform@example.test' }
      const deployment = source === 'deployment'
      await writeFile(join(directory, 'wrongform.config.ts'), `const config: object = ${JSON.stringify({
        publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url }, masterKey: masterKey.toString('base64'),
        storage: { default: 'local' }, plugins, ...(deployment && { smtp: { from: smtpSettings.from } }),
      })}\nexport default config\n`)
      const config = await loadWrongformConfig({ directory, env: deployment ? { WRONGFORM_SMTP_URL: smtpSettings.url } : {} })
      function start(mode: 'api' | 'worker') {
        const queue = new PostgresJobQueue(url, () => {})
        return startConfiguredServer({
          directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url),
          closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
          corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])),
          config: { ...config, mode },
          http: { hostname: '127.0.0.1', port: 0, setupKeyDigest: createHash('sha256').update(setupKey).digest(),
            adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
            browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
        })
      }
      const server = await start('api')
      let worker: Awaited<ReturnType<typeof start>> | undefined
      try {
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing listener')}`
        expect(await (await fetch(base + '/readyz')).json()).toEqual({ status: 'ready' })
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        worker = await start('worker')
        expect(await (await fetch(base + '/api/v1/setup?defaults=1')).json()).toEqual({
          required: true, publicUrl: config.publicUrl, ...(!deployment && { smtpSetupAvailable: true }),
        })
        const post = (path: string, body: object, headers: Record<string, string>) => fetch(base + path, {
          method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        const operatorEmail = 'operator@example.test'
        expect((await post('/api/v1/setup', { email: operatorEmail, name: 'Operator', password: 'setup fixture password',
          publicUrl: base, ...(!deployment && { smtp: smtpSettings }) },
          { 'X-WF-Setup-Key': setupKey })).status).toBe(204)
        const [row] = await pool.query('SELECT id FROM core.users WHERE email = $1', [operatorEmail])
        const session = await createIdentitySessions(database, { masterKey }).issue(identifier.parse(row).id, { mfaSatisfied: true })
        const headers = { cookie: sessionCookies(session).map(cookie => cookie.split(';', 1)[0]).join('; '), 'x-wf-csrf': session.csrfToken }
        expect((await post('/api/platform/v1/plans', { id: 'demo', name: 'Demo', limits }, headers)).status).toBe(201)
        const owner = 'owner@example.test'
        const created = await post('/api/platform/v1/tenants', { name: 'SMTP Demo', slug: 'smtp-demo', planId: 'demo', ownerEmail: owner }, headers)
        expect(created.status).toBe(201)
        const { id: tenantId } = identifier.parse(await created.json())

        const deliveredLink = (subject: string, pathPrefix: string) => vi.waitFor(async () => {
          const list = mailList.parse(await (await fetch(mailbox + '/api/v1/messages')).json())
          const found = list.messages.find(mail => mail.Subject === subject && mail.To.some(entry => entry.Address === owner))
          if (!found) throw new Error('Waiting for the expected email')
          const email = message.parse(await (await fetch(mailbox + '/api/v1/message/' + encodeURIComponent(found.ID))).json())
          const link = email.Text.split(/\r?\n/u).find(line => line.startsWith(base + pathPrefix))
          if (!link) throw new Error('The email does not contain the expected link')
          expect(email.HTML).toContain(`href="${link}"`)
          return link
        }, { timeout: 12_000, interval: 100 })

        const invitation = await deliveredLink('Your WrongForm invitation', '/admin/invitations/accept#')
        const browser = await chromium.launch()
        try {
          const page = await browser.newPage({ locale: 'en-US' })
          await page.goto(invitation)
          await page.getByRole('button', { name: 'Accept invitation' }).click()
          await browserExpect(page.getByRole('heading', { name: 'Invitation accepted' })).toBeVisible()
          await worker.stop()
          worker = await start('worker')
          await page.goto(base + '/admin/login')
          await page.getByRole('link', { name: 'Sign in with an email link' }).click()
          await page.getByLabel('Email address').fill(owner)
          await page.getByRole('button', { name: 'Send link' }).click()
          await page.goto(await deliveredLink('Your WrongForm sign-in link', '/api/v1/auth/magic-link/'))
          await page.getByRole('button', { name: 'Sign in', exact: true }).click()
          await browserExpect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
          expect(await (await page.request.get(base + '/api/v1/me')).json()).toMatchObject({ memberships: [{ tenantId, tenantSlug: 'smtp-demo' }] })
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
