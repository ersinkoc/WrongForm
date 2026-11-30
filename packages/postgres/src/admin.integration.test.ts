import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { hashPassword, newId } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { authenticatorCode, identityDatabase, installAuthPlugins, magicInstallation, passwordInstallation, totpInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const example = { id: 'example-hello', package: '@wrongform/plugin-example-hello', version: '0.1.0', trust: 'platform' } as const
const audit = { id: 'audit', package: '@wrongform/plugin-audit', version: '0.1.0', trust: 'core' } as const
const auth = [passwordInstallation, totpInstallation, magicInstallation] as const
const password = 'WrongForm Browser Passphrase'
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

async function addPackage(directory: string, { id, ...installation }: typeof example | typeof audit, permissions: readonly string[]) {
  await symlink(fileURLToPath(new URL(`../../../plugins/${id}/`, import.meta.url)), join(directory, 'node_modules', installation.package), 'junction')
  const file = join(directory, 'wrongform.plugins.lock.json')
  const lock = v.object({ version: v.number(), plugins: v.record(v.unknown()) }).parse(JSON.parse(await readFile(file, 'utf8')))
  await writeFile(file, JSON.stringify({ ...lock, plugins: { ...lock.plugins, [id]: { ...installation, permissions } } }))
}

async function signIn(page: Page, email: string) {
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

async function selectOrganization(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Organization' }).press('Enter')
  const document = page.waitForResponse(response => response.request().resourceType() === 'document' && response.url().startsWith(new URL('/admin/', page.url()).href))
  await page.getByRole('option', { name, exact: true }).click()
  return document
}

async function post(page: Page, path: string, data: object) {
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'wf_csrf')?.value ?? expect.unreachable('Missing browser CSRF cookie')
  return page.request.post(new URL(path, page.url()).href, { data, headers: { 'X-WF-CSRF': csrf } })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the compiled admin through real HTTP for MFA, tenant access, invitations and email links', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-admin-browser-'))
  try {
    await installAuthPlugins(directory, auth)
    await addPackage(directory, example, ['http:routes', 'hooks:form.beforePublish', 'events:subscribe:tenant.created'])
    await addPackage(directory, audit, ['audit:capture'])
    await withTestDatabase(async ({ pool, url }) => {
      const masterKey = Buffer.alloc(32, 52)
      const database = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      const queue = new PostgresJobQueue(url, () => {})
      const send = vi.fn<(message: { readonly template: string; readonly data: Readonly<Record<string, unknown>> }) => Promise<Record<string, never>>>(async () => ({}))
      const plugins = [...auth, audit, example]
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(),
        corePackages: new Map(plugins.filter(plugin => plugin.trust === 'core').map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} },
        config: { publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url }, masterKey: masterKey.toString('base64'), storage: { default: 'local' }, plugins },
        platformNotify: { send }, http: { hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        const owner = newId('usr')
        await pool.query(`INSERT INTO core.users (id, name, email, password_hash, is_platform_admin) VALUES
          ($1, 'Operator', 'operator@example.test', $4, true), ($2, 'Owner', 'owner@example.test', $4, false),
          ($3, 'Editor', 'editor@example.test', $4, false)`, [newId('usr'), owner, newId('usr'), await hashPassword(password)])
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing admin listener')}`
        const browser = await chromium.launch()
        try {
          const operator = await browser.newPage({ locale: 'en-US' })
          const errors: Error[] = []
          operator.on('pageerror', error => errors.push(error))
          await operator.goto(`${base}/admin/platform/tenants`)
          await browserExpect(heading(operator, 'Sign in')).toBeVisible()
          expect(new URL(operator.url()).searchParams.get('returnTo')).toBe('/admin/platform/tenants')
          await signIn(operator, 'operator@example.test')
          await browserExpect(heading(operator, 'Verify your identity')).toBeVisible()
          await operator.getByRole('button', { name: 'Set up an authenticator' }).click()
          const key = await operator.getByLabel('Setup key').inputValue()
          await operator.getByLabel('Verification code').fill(authenticatorCode(key, Math.floor(Date.now() / 30_000)))
          await operator.getByRole('button', { name: 'Confirm setup' }).click()
          await browserExpect(heading(operator, 'Recovery codes')).toBeVisible()
          const recovery = await operator.locator('main code').first().innerText()
          await operator.getByRole('button', { name: 'Continue' }).click()
          await browserExpect(heading(operator, 'Platform tenants')).toBeVisible()
          expect(new URL(operator.url()).pathname).toBe('/admin/platform/tenants')

          const plans = { forms: null, members: 5, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
          expect((await post(operator, '/api/platform/v1/plans', { id: 'fixture', name: 'Fixture', limits: plans })).status()).toBe(201)
          const provision = (slug: string, name: string) => post(operator, '/api/platform/v1/tenants', { slug, name, planId: 'fixture', ownerUserId: owner })
          const created = await provision('primary', 'Primary team')
          expect(created.status()).toBe(201)
          expect((await provision('other', 'Other team')).status()).toBe(201)
          const { id: tenantId } = v.object({ id: v.string() }).parse(await created.json())
          await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)`, [tenantId, example.id])
          await operator.reload()
          await browserExpect(operator.getByRole('rowheader', { name: 'Primary team' })).toBeVisible()
          await operator.getByRole('button', { name: 'Sign out' }).click()
          await signIn(operator, 'operator@example.test')
          await operator.getByLabel('Verification code').fill(recovery)
          await operator.getByRole('button', { name: 'Verify', exact: true }).click()
          await browserExpect(heading(operator, 'Overview')).toBeVisible()
          expect(await operator.evaluate(() => Object.keys(localStorage))).toEqual([])

          const member = await browser.newPage({ locale: 'en-US', viewport: { width: 390, height: 844 } })
          member.on('pageerror', error => errors.push(error))
          await member.goto(`${base}/admin/settings/plugins`)
          await signIn(member, 'owner@example.test')
          await browserExpect(heading(member, 'You don’t have access to this page')).toBeVisible()
          const primaryDocument = await selectOrganization(member, 'Primary team')
          expect(await primaryDocument.text()).toContain('@wrongform/plugin-example-hello/builder')
          await browserExpect(heading(member, 'Plugins')).toBeVisible()
          await browserExpect(member.getByRole('rowheader', { name: /Hello example/u })).toBeVisible()
          await member.getByRole('link', { name: 'Organization', exact: true }).click()
          await browserExpect(heading(member, 'Primary team')).toBeVisible()
          await member.goBack()
          await browserExpect(heading(member, 'Plugins')).toBeVisible()
          await member.getByRole('link', { name: 'Audit history' }).click()
          await browserExpect(member.getByRole('rowheader', { name: 'tenant.created' })).toBeVisible()
          const otherDocument = await selectOrganization(member, 'Other team')
          expect(await otherDocument.text()).not.toContain('@wrongform/plugin-example-hello/builder')
          await browserExpect(member.getByRole('combobox', { name: 'Organization' })).toHaveText('Other team')
          await member.getByRole('combobox', { name: 'Language' }).press('Enter')
          await member.getByRole('option', { name: 'Türkçe' }).click()
          await browserExpect(heading(member, 'Denetim geçmişi')).toBeVisible()
          await browserExpect(member.locator('html')).toHaveAttribute('lang', 'tr')
          await member.reload()
          await browserExpect(heading(member, 'Denetim geçmişi')).toBeVisible()
          expect(await member.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390)

          await member.getByRole('combobox', { name: 'Kuruluş' }).press('Enter')
          await member.getByRole('option', { name: 'Primary team', exact: true }).click()
          await browserExpect(member.getByRole('combobox', { name: 'Kuruluş' })).toHaveText('Primary team')
          const [editorRole] = await pool.query(`SELECT id FROM core.roles WHERE tenant_id = $1 AND key = 'editor'`, [tenantId])
          expect((await post(member, '/api/v1/members', { email: 'editor@example.test', roleId: editorRole?.id })).status()).toBe(201)
          function linkFrom(template: string) {
            const value = send.mock.calls.find(([message]) => message.template === template)?.[0].data.url
            if (typeof value !== 'string') throw new Error(`Missing ${template} delivery`)
            const link = new URL(value)
            return base + link.pathname + link.search + link.hash
          }
          const editor = await browser.newPage({ locale: 'en-US' })
          await vi.waitFor(() => expect(linkFrom('invite')).toContain('/admin/invitations/accept#'), { timeout: 7_000 })
          await editor.goto(linkFrom('invite'))
          await browserExpect(heading(editor, 'Accept invitation')).toBeVisible()
          expect(await pool.query(`SELECT status FROM core.memberships WHERE tenant_id = $1 AND role_id = $2`, [tenantId, String(editorRole?.id)]))
            .toEqual([{ status: 'invited' }])
          await editor.getByRole('button', { name: 'Accept invitation' }).click()
          await browserExpect(heading(editor, 'Invitation accepted')).toBeVisible()
          expect(new URL(editor.url()).hash).toBe('')
          await editor.getByRole('link', { name: 'Sign in', exact: true }).click()
          await editor.getByRole('link', { name: 'Sign in with an email link' }).click()
          await editor.getByLabel('Email address').fill('editor@example.test')
          await editor.getByRole('button', { name: 'Send link' }).click()
          await browserExpect(editor.getByRole('status')).toContainText('If an account exists')
          await vi.waitFor(() => expect(linkFrom('magic-link')).toContain('/api/v1/auth/magic-link/'), { timeout: 7_000 })
          await editor.goto(linkFrom('magic-link'))
          await editor.getByRole('button', { name: 'Sign in', exact: true }).click()
          await browserExpect(heading(editor, 'Overview')).toBeVisible()
          await selectOrganization(editor, 'Primary team')
          await browserExpect(heading(editor, 'Overview')).toBeVisible()
          await browserExpect(editor.getByRole('link', { name: 'Plugins' })).toHaveCount(0)
          await editor.goto(`${base}/admin/settings/plugins`)
          await browserExpect(heading(editor, 'You don’t have access to this page')).toBeVisible()
          expect(errors).toEqual([])
        } finally { await browser.close() }
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 65_000)
