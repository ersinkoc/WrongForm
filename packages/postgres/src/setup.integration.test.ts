import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { v } from '@oxog/vld'
import { createFirstPlatformAdmin, createFirstPlatformAdminInDatabase, emptySchema, hashPassword, newId, runCoreMigrations, SecretKeyRing, SecretStore } from '@wrongform/kernel'
import type { DatabasePool } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { authenticatorCode, freshAuthenticatorCounter, identityDatabase, installAuthPlugins, passkeyInstallation, passwordInstallation, totpInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { writeNotificationFixture } from './plugin-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const key = Buffer.alloc(32, 19).toString('base64url')
const account = { name: 'First Operator', email: 'operator@example.test', password: 'WrongForm Browser Setup Passphrase' }
const installedUrl = 'https://portal.example.test:8443'
const plugins = [passwordInstallation, totpInstallation]
const dbTest = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const smtpSecret = { owner: 'notify-smtp', name: 'installation-settings' }
const smtpSecretAddress = { tenantId: null, ...smtpSecret }
const smtpSettings = { url: 'smtps://fixture:fixture-password@smtp.example.test', from: 'fixture@example.test' }
const smtpSecretValue = JSON.stringify(smtpSettings)
const setupMasterKey = Buffer.alloc(32, 35)

async function localPasskeyPort() {
  const listener = createServer().listen(0, '127.0.0.1')
  try {
    await once(listener, 'listening')
    const address = listener.address()
    if (!address || typeof address === 'string') throw new Error('Expected an available local TCP port')
    return address.port
  } finally { await listener[Symbol.asyncDispose]() }
}

async function withSetupServer(run: (base: string, pool: DatabasePool) => Promise<void>, mode?: 'available' | 'configured' | 'passkey') {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-setup-'))
  try {
    const passkeys = mode === 'passkey'
    const auth = passkeys ? [...plugins, passkeyInstallation] : plugins
    await installAuthPlugins(directory, auth)
    const channel = !passkeys && mode && await writeNotificationFixture(directory, 'smtp')
    const installedPlugins = channel ? [...auth, channel.installation] : auth
    const port = passkeys ? await localPasskeyPort() : 0
    const publicUrl = passkeys ? 'http://localhost:' + port : 'http://127.0.0.1'
    await withTestDatabase(async ({ pool, url }) => {
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database: identityDatabase(pool, ['migrations', 'plugins', 'tenancy']), installationPool: pool, queue,
        subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} },
        corePackages: new Map(installedPlugins.map(plugin => [plugin.id, plugin.package])),
        config: { mode: 'api', publicUrl, database: { url, platformUrl: url },
          masterKey: setupMasterKey.toString('base64'), storage: { default: 'local' }, plugins: installedPlugins,
          ...(mode === 'configured' && { smtp: smtpSettings }) },
        http: { hostname: '127.0.0.1', port, setupKeyDigest: createHash('sha256').update(key).digest(),
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        await run(passkeys ? publicUrl : `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing setup listener')}`, pool)
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}

function submit(base: string, headers: Record<string, string>, input: typeof account & {
  readonly publicUrl?: string
  readonly smtp?: typeof smtpSettings
} = account) {
  return fetch(`${base}/api/v1/setup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(input),
  })
}

dbTest('validates and saves setup SMTP only through the available core provider', async () => {
  await withSetupServer(async (base, pool) => {
    const statusUrl = `${base}/api/v1/setup`
    expect(await (await fetch(statusUrl)).json()).toEqual({ required: true })
    expect(await (await fetch(statusUrl + '?defaults=1')).json()).toEqual({
      required: true, publicUrl: 'http://127.0.0.1', smtpSetupAvailable: true,
    })
    const headers = { 'X-WF-Setup-Key': key }
    const input = { ...account, publicUrl: installedUrl, smtp: smtpSettings }
    expect((await submit(base, {}, input)).status).toBe(403)
    for (const password of ['  ＷＲＯＮＧＦＯＲＭ  ', account.email.toUpperCase()]) {
      const refused = await submit(base, headers, { ...input, password })
      expect(refused.status).toBe(422)
      expect(await refused.json()).toMatchObject({ code: 'validation.password_context' })
      expect(await pool.query('SELECT id FROM core.users')).toEqual([])
    }
    const common = await submit(base, headers, { ...input, password: 'Password123' })
    expect(common.status).toBe(422)
    expect(await common.json()).toMatchObject({ code: 'validation.password_common' })
    expect(await pool.query('SELECT id FROM core.users')).toEqual([])
    const invalid = await submit(base, headers, { ...input, smtp: { ...smtpSettings, url: 'https://fixture-invalid.example.test' } })
    expect(invalid.status).toBe(422)
    const problem = await invalid.text()
    expect(problem).toContain('validation.setup_smtp')
    expect(problem).not.toContain('fixture-invalid')
    expect(await pool.query('SELECT id FROM core.users')).toEqual([])
    expect(await pool.query('SELECT id FROM core.secrets')).toEqual([])
    expect((await submit(base, headers, input)).status).toBe(204)
    const store = new SecretStore(identityDatabase(pool, ['plugins']), new SecretKeyRing(1, [{ version: 1, key: setupMasterKey }]))
    expect(await store.get(smtpSecretAddress)).toBe(smtpSecretValue)
    expect(await (await fetch(statusUrl + '?defaults=1')).json()).toEqual({ required: false })
    expect((await submit(base, headers, { ...input, smtp: { ...smtpSettings, from: 'different@example.test' } })).status).toBe(409)
    expect(await store.get(smtpSecretAddress)).toBe(smtpSecretValue)
  }, 'available')
}, 60_000)

dbTest('keeps deployment SMTP authoritative when the setup route receives a pair', async () => {
  await withSetupServer(async (base, pool) => {
    expect(await (await fetch(`${base}/api/v1/setup?defaults=1`)).json())
      .toEqual({ required: true, publicUrl: 'http://127.0.0.1' })
    const headers = { 'X-WF-Setup-Key': key }
    expect((await submit(base, headers, { ...account, smtp: smtpSettings })).status).toBe(422)
    expect(await pool.query('SELECT id FROM core.users')).toEqual([])
    expect(await pool.query('SELECT id FROM core.secrets')).toEqual([])
    expect((await submit(base, headers)).status).toBe(204)
  }, 'configured')
}, 60_000)

dbTest('sets up the first administrator in Chromium and reaches the platform through normal MFA', async () => {
  await withSetupServer(async (base, pool) => {
    expect(await pool.query('SELECT id FROM core.users')).toEqual([])
    const status = await fetch(`${base}/api/v1/setup`)
    expect(status.headers.get('cache-control')).toBe('no-store')
    expect(await status.json()).toEqual({ required: true })
    expect(await (await fetch(`${base}/api/v1/setup?defaults=1`)).json()).toEqual({ required: true, publicUrl: 'http://127.0.0.1' })
    const refusedHeaders: readonly Record<string, string>[] = [
      {}, { 'X-WF-Setup-Key': 'invalid' }, { 'X-WF-Setup-Key': key, Origin: 'https://elsewhere.example.test' },
    ]
    for (const headers of refusedHeaders) {
      const refused = await submit(base, headers)
      expect(refused.status).toBe(403)
      const problem = await refused.text()
      expect(problem).toContain('auth.invalid_setup_key')
      expect(problem).not.toContain(key)
    }
    const setupHeaders = { 'X-WF-Setup-Key': key }
    const malformed = await submit(base, setupHeaders, { ...account, publicUrl: 'https://portal.example.test/path' })
    expect(malformed.status).toBe(422)
    expect(await malformed.json()).toMatchObject({ issues: [{ path: ['publicUrl'] }] })
    await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT setup_audit_fixture CHECK (action <> 'auth.platform_admin.created')")
    try {
      expect((await submit(base, setupHeaders, { ...account, publicUrl: installedUrl })).status).toBe(500)
    } finally { await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT setup_audit_fixture') }
    expect(await pool.query('SELECT id FROM core.users')).toHaveLength(0)
    expect(await pool.query('SELECT public_url FROM core.installation_settings')).toEqual([])

    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] })
      const errors: Error[] = []
      page.on('pageerror', error => errors.push(error))
      await page.goto(`${base}/admin/platform/tenants`)
      await browserExpect(page.getByRole('heading', { name: 'Set up WrongForm' })).toBeVisible()
      await browserExpect(page.getByLabel('SMTP server URL')).toHaveCount(0)
      expect(new URL(page.url()).pathname).toBe('/admin/setup')
      await page.getByLabel('Installation key').fill(key)
      const address = page.getByRole('textbox', { name: 'Public URL', exact: true })
      await browserExpect(address).toHaveValue('http://127.0.0.1')
      await address.fill(`${installedUrl}/`)
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill(account.name)
      await page.getByLabel('Email address').fill(account.email)
      await page.getByLabel(/^Password\b/u).fill(account.password)
      await page.getByLabel('Confirm password').fill('Different confirmation')
      await page.getByRole('button', { name: 'Create administrator' }).click()
      await browserExpect(page.getByRole('alert')).toHaveText('Enter the same password in both fields.')
      await page.getByLabel('Confirm password').fill(account.password)
      const created = page.waitForResponse(response => response.url() === `${base}/api/v1/setup` && response.request().method() === 'POST')
      await page.getByRole('button', { name: 'Create administrator' }).click()
      const response = await created
      expect(response.status()).toBe(204)
      expect(response.headers()['cache-control']).toBe('no-store')
      expect(response.headers()['set-cookie']).toBeUndefined()
      expect(response.url()).not.toContain(key)
      await browserExpect(page.getByRole('heading', { name: 'Platform administration', exact: true })).toBeVisible()
      expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/admin/platform/tenants')
      expect(await (await fetch(`${base}/api/v1/setup?defaults=1`)).json()).toEqual({ required: false })
      expect(await pool.query('SELECT public_url FROM core.installation_settings')).toEqual([{ public_url: installedUrl }])
      expect((await submit(base, { 'X-WF-Setup-Key': key })).status).toBe(409)
      const setupKeySignIn = await fetch(`${base}/api/v1/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, password: key }),
      })
      expect(setupKeySignIn.status).toBe(401)
      expect(setupKeySignIn.headers.getSetCookie()).toEqual([])

      await pool.query(`
        UPDATE core.users SET created_at = statement_timestamp() - interval '2 years'
        WHERE email = $1
      `, [account.email])
      const email = page.getByLabel('Email address')
      const password = page.getByLabel(/^Password\b/u)
      await browserExpect(email).toHaveAttribute('autocomplete', 'username')
      await browserExpect(password).toHaveAttribute('autocomplete', 'current-password')
      await email.fill(account.email)
      await page.evaluate(async value => {
        const clipboard = 'clipboard' in navigator ? navigator.clipboard : undefined
        if (!clipboard || typeof clipboard !== 'object' || !('writeText' in clipboard) || typeof clipboard.writeText !== 'function') {
          throw new Error('The browser clipboard is unavailable')
        }
        await clipboard.writeText(value)
      }, account.password)
      await password.press('Control+V')
      await browserExpect(password).toHaveValue(account.password)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await browserExpect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
      await page.getByRole('button', { name: 'Set up an authenticator' }).click()
      const secret = await page.getByLabel('Setup key').inputValue()
      await page.getByLabel('Verification code').fill(authenticatorCode(secret, await freshAuthenticatorCounter()))
      await page.getByRole('button', { name: 'Confirm setup' }).click()
      await browserExpect(page.getByRole('heading', { name: 'Recovery codes' })).toBeVisible()
      await page.getByRole('button', { name: 'Continue' }).click()
      await browserExpect(page.getByRole('heading', { name: 'Organizations', exact: true })).toBeVisible()
      expect(errors).toEqual([])
    } finally { await browser.close() }
  })
}, 60_000)

dbTest('returns a visible management tab to sign-in after the server revokes its session', async () => {
  await withSetupServer(async (base, pool) => {
    expect((await submit(base, { 'X-WF-Setup-Key': key })).status).toBe(204)
    const userId = newId('usr')
    const password = 'Synthetic browser session password'
    const email = 'visible-session@example.test'
    await pool.query('INSERT INTO core.users (id, name, email, password_hash) VALUES ($1,$2,$3,$4)',
      [userId, 'Visible session fixture', email, await hashPassword(password)])
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US' })
      const security = base + '/admin/account/security'
      let releaseTotp: () => void = () => expect.unreachable('Expected the authenticator status gate')
      const totpGate = new Promise<void>(resolve => { releaseTotp = resolve })
      await page.route(url => url.pathname === '/api/v1/me/totp', async route => {
        await totpGate
        await route.continue()
      })
      await page.goto(security)
      await page.getByLabel('Email address').fill(email)
      await page.locator('input[autocomplete="current-password"]').fill(password)
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await browserExpect(page).toHaveURL(security)
      await page.getByRole('button', { name: 'Change password', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Change password' })
      await dialog.getByLabel(/^Current password\b/u).fill(password)
      await dialog.getByLabel(/^New password\b/u).fill('Another synthetic password')
      const confirmation = dialog.getByLabel(/^Confirm new password\b/u)
      await confirmation.fill('Another synthetic password')
      releaseTotp()
      await browserExpect(page.getByRole('button', { name: 'Set up an authenticator', includeHidden: true })).toBeAttached()
      await browserExpect(confirmation).toBeFocused()
      await browserExpect(confirmation).toHaveValue('Another synthetic password')

      expect(await pool.query('UPDATE core.sessions SET revoked_at = clock_timestamp() WHERE user_id = $1 RETURNING id', [userId]))
        .toHaveLength(1)
      const denied = page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/me/password')
      await dialog.getByRole('button', { name: 'Save password', exact: true }).click()
      expect((await denied).status()).toBe(401)
      await browserExpect(page).toHaveURL(url => url.pathname === '/admin/login')
      await browserExpect(dialog).toBeHidden()
    } finally { await browser.close() }
  })
}, 60_000)

dbTest('opens a password sign-in link only for the requested organization membership', async () => {
  await withSetupServer(async (base, pool) => {
    expect((await submit(base, { 'X-WF-Setup-Key': key })).status).toBe(204)
    const north = { slug: 'north-office', name: 'North Office', tenantId: newId('tnt'), form: 'North intake' }
    const south = { slug: 'south-office', name: 'South Office', tenantId: newId('tnt'), form: 'South intake' }
    const member = { id: newId('usr'), email: 'member@example.test', password: ' Local membership test password ' }
    const restricted = { id: newId('usr'), email: 'restricted@example.test', password: ' Restricted test password ' }
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('sign-in-test','Sign-in test','{}')")
    for (const user of [member, restricted]) {
      await pool.query('INSERT INTO core.users (id,name,email,password_hash) VALUES ($1,$2,$3,$4)',
        [user.id, user.email, user.email, await hashPassword(user.password)])
    }
    for (const organization of [north, south]) {
      const { tenantId, slug, name, form } = organization
      const role = newId('rol')
      const workspace = newId('ws')
      await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,$2,$3,'sign-in-test','active')", [tenantId, slug, name])
      await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Office forms')", [workspace, tenantId])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'reader','Reader',ARRAY['forms:read'])", [role, tenantId])
      await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
        VALUES ($1,$2,$3,'intake',$4,'draft',$5,$6)`, [newId('frm'), tenantId, workspace, form, emptySchema('en'), member.id])
      for (const user of organization === north ? [member] : [member, restricted]) {
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, user.id, role])
      }
    }
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US' })
      async function signIn(target: typeof page, user: Pick<typeof member, 'email' | 'password'>, tenant?: string) {
        const query = new URLSearchParams({ returnTo: '/admin/forms', ...(tenant && { tenant }) })
        await target.goto(base + '/admin/login?' + query)
        await browserExpect(target.getByRole('heading', { name: 'Organization sign-in' })).toBeVisible()
        await target.getByLabel('Email address').fill(user.email)
        await target.locator('input[autocomplete="current-password"]').fill(user.password)
        const accepted = target.waitForResponse(item => item.url() === base + '/api/v1/auth/login' && item.request().method() === 'POST')
        await target.getByRole('button', { name: 'Sign in', exact: true }).click()
        expect((await accepted).status()).toBe(200)
      }
      await signIn(page, member)
      await page.getByRole('button', { name: north.name, exact: true }).click()
      await browserExpect(page.getByText(north.form, { exact: true })).toBeVisible()
      await browserExpect(page.getByText(south.form, { exact: true })).toHaveCount(0)

      const scoped = await browser.newPage({ locale: 'en-US' })
      await signIn(scoped, member, south.slug)
      await browserExpect(scoped.getByRole('heading', { name: south.name, exact: true })).toBeVisible({ timeout: 5_000 })
      await scoped.getByRole('button', { name: 'Open this organization', exact: true }).click()
      await browserExpect(scoped.getByText(south.form, { exact: true })).toBeVisible()
      await browserExpect(scoped.getByText(north.form, { exact: true })).toHaveCount(0)
      await browserExpect(scoped).toHaveURL(base + '/admin/forms')
      expect(await (await scoped.request.get(base + '/api/v1/me')).json()).toMatchObject({ activeTenantId: south.tenantId })

      const otherLink = new URLSearchParams({ tenant: north.slug, returnTo: '/admin/forms' })
      await scoped.goto(base + '/admin/login?' + otherLink)
      await browserExpect(scoped.getByRole('heading', { name: north.name, exact: true })).toBeVisible()
      await scoped.getByRole('button', { name: 'Open this organization', exact: true }).click()
      await browserExpect(scoped.getByText(north.form, { exact: true })).toBeVisible()
      await browserExpect(scoped).toHaveURL(base + '/admin/forms')

      const denied = await browser.newPage({ locale: 'en-US' })
      await signIn(denied, restricted, north.slug)
      await browserExpect(denied.getByRole('heading', { name: 'Organization link unavailable', exact: true })).toBeVisible()
      await browserExpect(denied.getByRole('button', { name: 'Open this organization', exact: true })).toHaveCount(0)
      const csrf = (await denied.context().cookies(base)).find(cookie => cookie.name === '__Host-wf_csrf')?.value
        ?? expect.unreachable('Expected the signed-in browser request proof')
      const refused = await denied.request.post(base + '/api/v1/session/switch-tenant', {
        headers: { Origin: base, 'X-WF-CSRF': csrf }, data: { tenantId: north.tenantId },
      })
      expect(refused.status()).toBe(403)
      expect(await (await denied.request.get(base + '/api/v1/me')).json()).toMatchObject({
        user: { id: restricted.id }, memberships: [{ tenantId: south.tenantId }],
      })
    } finally { await browser.close() }
  })
}, 60_000)

dbTest('keeps browser passkeys and pending second factors scoped to their accounts', async () => {
  await withSetupServer(async (base, pool) => {
    expect((await submit(base, { 'X-WF-Setup-Key': key })).status).toBe(204)
    const second = { name: 'Second Operator', email: 'second-operator@example.test', password: 'Synthetic second operator password' }
    await pool.query('INSERT INTO core.users (id,name,email,password_hash,is_platform_admin) VALUES ($1,$2,$3,$4,true)',
      [newId('usr'), second.name, second.email, await hashPassword(second.password)])
    const browser = await chromium.launch()
    try {
      const security = base + '/admin/account/security'
      const profile = base + '/api/v1/me'
      const mfa = base + '/api/v1/auth/mfa/passkey'
      const postResponse = (page: Page, path: string) => page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === path)
      async function passwordSignIn(page: Page, user: typeof account) {
        await page.goto(security)
        await page.getByLabel('Email address').fill(user.email)
        await page.locator('input[autocomplete="current-password"]').fill(user.password)
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        await browserExpect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
        return v.string().parse(new URL(page.url()).searchParams.get('challengeId'))
      }
      async function signOut(page: Page) {
        await page.getByRole('banner').getByRole('button', { name: /@/ }).click()
        await Promise.all([
          page.waitForURL(url => url.pathname === '/admin/login'),
          page.getByRole('button', { name: 'Sign out', exact: true }).click(),
        ])
      }
      async function register(user: typeof account, label: string) {
        const page = await browser.newPage({ locale: 'en-US' })
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('WebAuthn.enable')
        await cdp.send('WebAuthn.addVirtualAuthenticator', {
          options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true,
            isUserVerified: true, automaticPresenceSimulation: true },
        })
        await passwordSignIn(page, user)
        await page.getByRole('button', { name: 'Set up an authenticator', exact: true }).click()
        const secret = await page.getByLabel('Setup key').inputValue()
        await page.getByLabel('Verification code').fill(authenticatorCode(secret, await freshAuthenticatorCounter()))
        await page.getByRole('button', { name: 'Confirm setup', exact: true }).click()
        await browserExpect(page.getByRole('heading', { name: 'Recovery codes', exact: true })).toBeVisible()
        const recoveryCode = v.string().min(1).parse(await page.locator('code').first().textContent())
        await page.getByRole('button', { name: 'Continue', exact: true }).click()
        await page.getByRole('textbox', { name: 'Passkey name' }).fill(label)
        const options = postResponse(page, '/api/v1/me/passkeys/options')
        const registration = postResponse(page, '/api/v1/me/passkeys')
        await page.getByRole('button', { name: 'Add passkey', exact: true }).click()
        expect((await options).status()).toBe(200)
        const created = await registration
        expect(created.status()).toBe(201)
        await browserExpect(page.getByText(label, { exact: true })).toBeVisible()
        const proof = v.object({ response: v.object({ id: v.string() }) }).parse(created.request().postDataJSON())
        return { user, page, label, secret, recoveryCode, credentialId: proof.response.id }
      }
      const first = await register(account, 'First operator device')
      const other = await register(second, 'Second operator device')
      const factors = (page: Page, challengeId: string) => page.request.get(mfa + '?' + new URLSearchParams({ challengeId }))
      for (const own of [first, other]) {
        const { page, label, user, recoveryCode } = own
        const inventory = await page.request.get(base + '/api/v1/me/passkeys')
        expect(inventory.status()).toBe(200)
        expect(await inventory.json()).toMatchObject({ origin: base, keys: [{ label }] })
        await signOut(page)
        await page.goto(security)
        const options = postResponse(page, '/api/v1/auth/passkey/options')
        const primary = postResponse(page, '/api/v1/auth/passkey')
        await page.getByRole('button', { name: 'Sign in with a passkey', exact: true }).click()
        expect((await options).status()).toBe(200)
        expect((await primary).status()).toBe(200)
        await browserExpect(page.getByRole('heading', { name: 'Verify your identity' })).toBeVisible()
        const challengeId = v.string().parse(new URL(page.url()).searchParams.get('challengeId'))
        expect(await (await factors(page, challengeId)).json()).toEqual({ available: false })
        expect((await page.request.get(profile)).status()).toBe(401)
        await page.getByLabel('Verification code').fill(recoveryCode)
        await page.getByRole('button', { name: 'Verify', exact: true }).click()
        await browserExpect(page).toHaveURL(security)
        expect(await (await page.request.get(profile)).json()).toMatchObject({ user: { email: user.email } })
        await signOut(page)
      }
      const firstChallenge = await passwordSignIn(first.page, first.user)
      const otherChallenge = await passwordSignIn(other.page, other.user)
      for (const [own, ownChallenge, foreignChallenge] of [[first, firstChallenge, otherChallenge], [other, otherChallenge, firstChallenge]] as const) {
        const { page, credentialId, user } = own
        expect(await (await factors(page, foreignChallenge)).json()).toEqual({ available: false })
        expect(await (await factors(page, ownChallenge)).json()).toEqual({ available: true })
        const cookies = await page.context().cookies(base)
        const csrf = v.string().parse(cookies.find(cookie => cookie.name === '__Host-wf_csrf')?.value)
        const pending = v.string().parse(cookies.find(cookie => cookie.name === '__Host-wf_session')?.value)
        const denied = await page.request.post(mfa + '/options', { headers: { Origin: base, 'X-WF-CSRF': csrf }, data: { challengeId: foreignChallenge } })
        expect(denied.status()).toBe(401)
        const options = postResponse(page, '/api/v1/auth/mfa/passkey/options')
        const verified = postResponse(page, '/api/v1/auth/mfa/passkey')
        await page.getByRole('button', { name: 'Verify with a passkey', exact: true }).click()
        const offered = await options
        expect(offered.status()).toBe(200)
        expect(await offered.json()).toMatchObject({ options: { allowCredentials: [{ id: credentialId }] } })
        expect((await verified).status()).toBe(200)
        await browserExpect(page).toHaveURL(security)
        expect((await page.context().cookies(base)).find(cookie => cookie.name === '__Host-wf_session')?.value).not.toBe(pending)
        expect(await (await page.request.get(profile)).json()).toMatchObject({ user: { email: user.email } })
      }
      const currentDevices = first.page.getByRole('region', { name: 'Signed-in devices' })
      const endAll = currentDevices.getByRole('button', { name: 'Sign out everywhere' })
      await browserExpect(endAll).toBeVisible()
      let releaseRevocation!: () => void
      const pendingRevocation = new Promise<void>(resolve => { releaseRevocation = resolve })
      await first.page.route(base + '/api/v1/me/sessions', async route => {
        await pendingRevocation
        await route.continue()
      }, { times: 1 })
      await endAll.click()
      const revokeDialog = first.page.getByRole('alertdialog')
      const revoked = first.page.waitForResponse(response => response.request().method() === 'DELETE' &&
        new URL(response.url()).pathname === '/api/v1/me/sessions')
      try {
        await revokeDialog.getByRole('button', { name: 'Sign out everywhere' }).click()
        await browserExpect(revokeDialog.getByRole('status')).toHaveText('Signing out…')
        await browserExpect(currentDevices).toBeHidden()
      } finally { releaseRevocation() }
      expect((await revoked).status()).toBe(204)
      await browserExpect(first.page).toHaveURL(url => url.pathname === '/admin/login')
      expect((await first.page.request.get(profile)).status()).toBe(401)
      expect((await other.page.request.get(profile)).status()).toBe(200)
      await first.page.getByRole('link', { name: 'Forgot your password?' }).click()
      await first.page.getByLabel('Email address').fill(first.user.email)
      const recoveryOptions = postResponse(first.page, '/api/v1/auth/password-recovery/passkey')
      await first.page.getByRole('button', { name: 'Use a passkey', exact: true }).click()
      const recoveryStart = await recoveryOptions
      expect(recoveryStart.status(), await recoveryStart.text()).toBe(200)
      await browserExpect(first.page.getByRole('heading', { name: 'Reset password', exact: true })).toBeVisible()
      const newPassword = 'Fixture recovered account passphrase'
      await first.page.getByLabel(/^New password\b/u).fill(newPassword)
      await first.page.getByLabel(/^Confirm new password\b/u).fill(newPassword)
      await first.page.getByRole('button', { name: 'Reset password', exact: true }).click()
      await browserExpect(first.page.getByRole('alert')).toContainText('The reset link or verification could not be confirmed.')
      await pool.query(`UPDATE core.auth_identities a SET data = jsonb_set(a.data, '{lastCounter}', '0')
        FROM core.users u WHERE a.user_id = u.id AND a.provider = 'totp' AND u.email = $1`, [first.user.email])
      const freshCode = authenticatorCode(first.secret, await freshAuthenticatorCounter())
      await first.page.getByLabel('Authenticator app code (if required)').fill(freshCode)
      await first.page.getByRole('button', { name: 'Reset password', exact: true }).click()
      await browserExpect(first.page.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible()
      expect((await first.page.request.get(profile)).status()).toBe(401)
      expect((await other.page.request.get(profile)).status()).toBe(200)
      await first.page.getByRole('link', { name: 'Sign in', exact: true }).click()
      await passwordSignIn(first.page, { ...first.user, password: newPassword })
    } finally { await browser.close() }
  }, 'passkey')
}, 60_000)

dbTest('offers an optional SMTP pair in the browser when setup advertises it', async () => {
  await withSetupServer(async base => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ locale: 'en-US' })
      const submissions: unknown[] = []
      await page.route(url => url.pathname === '/api/v1/setup', async route => {
        if (route.request().method() === 'GET') {
          await route.fulfill({ json: { required: true, publicUrl: base, smtpSetupAvailable: true } })
        } else {
          submissions.push(route.request().postDataJSON() as unknown)
          await route.fulfill({ status: 422, json: { code: 'validation.failed' } })
        }
      })
      await page.goto(`${base}/admin/setup`)
      await page.getByLabel('Installation key').fill(key)
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill(account.name)
      await page.getByLabel('Email address').fill(account.email)
      await page.getByLabel(/^Password\b/u).fill(account.password)
      await page.getByLabel('Confirm password').fill(account.password)
      const smtpUrl = page.getByLabel('SMTP server URL')
      await browserExpect(smtpUrl).toHaveAttribute('type', 'password')
      await browserExpect(smtpUrl).toBeHidden()
      const submit = page.getByRole('button', { name: 'Create administrator' })
      const withoutSmtp = page.waitForResponse(response => response.url() === `${base}/api/v1/setup`)
      await submit.click()
      await withoutSmtp
      expect(submissions).toEqual([{ ...account, publicUrl: base }])
      await page.getByText('SMTP (optional)', { exact: true }).press('Enter')
      await smtpUrl.fill(smtpSettings.url)
      await submit.click()
      await browserExpect(page.getByRole('alert')).toHaveText('Enter both SMTP fields or leave both blank.')
      expect(submissions).toHaveLength(1)

      await page.getByLabel('SMTP sender').fill(smtpSettings.from)
      const withSmtp = page.waitForResponse(response => response.url() === `${base}/api/v1/setup`)
      await submit.click()
      await withSmtp
      expect(submissions.at(-1)).toEqual({ ...account, publicUrl: base, smtp: smtpSettings })
    } finally {
      await browser.close()
    }
  })
}, 60_000)

dbTest('serializes HTTP setup and the CLI provisioning entry point', async () => {
  await withSetupServer(async (base, pool) => {
    const [web, cli] = await Promise.all([
      submit(base, { 'X-WF-Setup-Key': key }, { ...account, publicUrl: installedUrl }),
      createFirstPlatformAdmin(pool, { ...account, email: 'cli@example.test' }).then(() => 204, (error: unknown) => {
        expect(error).toMatchObject({ code: 'conflict.platform_admin_exists' })
        return 409
      }),
    ])
    expect([web.status, cli].sort()).toEqual([204, 409])
    expect(await (await fetch(`${base}/api/v1/setup`)).json()).toEqual({ required: false })
    expect(await pool.query('SELECT id FROM core.users WHERE is_platform_admin')).toHaveLength(1)
    expect(await pool.query("SELECT id FROM core.audit_log WHERE action = 'auth.platform_admin.created'")).toHaveLength(1)
    expect(await pool.query('SELECT public_url FROM core.installation_settings')).toEqual(web.ok ? [{ public_url: installedUrl }] : [])
  })
}, 60_000)

dbTest('rolls back the encrypted installation setting when the audit fails and commits it with a successful setup', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['plugins'])
    const store = new SecretStore(database, new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 36) }]))
    const setup = (value: string) => createFirstPlatformAdminInDatabase(
      database, { ...account, publicUrl: installedUrl }, { store, ...smtpSecret, value },
    )
    await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT setup_audit_fixture CHECK (action <> 'auth.platform_admin.created')")
    try {
      await expect(setup(smtpSecretValue)).rejects.toThrow()
    } finally {
      await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT setup_audit_fixture')
    }
    expect(await pool.query('SELECT id FROM core.users WHERE is_platform_admin')).toEqual([])
    expect(await pool.query('SELECT public_url FROM core.installation_settings')).toEqual([])
    expect(await pool.query('SELECT id FROM core.audit_log')).toEqual([])
    expect(await store.get(smtpSecretAddress)).toBeNull()

    await setup(smtpSecretValue)
    expect(await pool.query('SELECT id FROM core.users WHERE is_platform_admin')).toHaveLength(1)
    expect(await pool.query('SELECT public_url FROM core.installation_settings')).toEqual([{ public_url: installedUrl }])
    expect(await pool.query("SELECT data FROM core.audit_log WHERE action = 'auth.platform_admin.created'")).toEqual([{ data: {} }])
    const [secret] = await pool.query('SELECT tenant_id, ciphertext FROM core.secrets')
    expect(secret?.tenant_id).toBeNull()
    if (!(secret?.ciphertext instanceof Uint8Array)) expect.unreachable('Missing encrypted installation setting')
    for (const value of Object.values(smtpSettings)) {
      expect(Buffer.from(secret.ciphertext).includes(value)).toBe(false)
    }
    await expect(setup('attempted replacement')).rejects.toMatchObject({ code: 'conflict.platform_admin_exists' })
    expect(await store.get(smtpSecretAddress)).toBe(smtpSecretValue)
  })
}, 60_000)

dbTest('writes an installation secret only when setup wins the race with the CLI', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['plugins'])
    const store = new SecretStore(database, new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 36) }]))
    const [setup, cli] = await Promise.allSettled([
      createFirstPlatformAdminInDatabase(
        database, { ...account, publicUrl: installedUrl }, { store, ...smtpSecret, value: smtpSecretValue },
      ),
      createFirstPlatformAdmin(pool, { ...account, email: 'cli@example.test' }),
    ])
    expect([setup.status, cli.status].sort()).toEqual(['fulfilled', 'rejected'])
    const rejected = [setup, cli].find(result => result.status === 'rejected')
    expect(rejected?.reason).toMatchObject({ code: 'conflict.platform_admin_exists' })
    expect(await store.get(smtpSecretAddress)).toBe(setup.status === 'fulfilled' ? smtpSecretValue : null)
  })
}, 60_000)
