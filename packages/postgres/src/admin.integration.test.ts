import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createWrongformKernel, emptySchema, hashPassword, newId } from '@wrongform/kernel'
import type { DatabasePool, DatabasePools } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { createManagementAuditProbe } from './admin-audit-test-fixture.js'
import { authenticatorCode, identityDatabase, installAuthPlugins, magicInstallation, passwordInstallation, totpInstallation } from './identity-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber } from './pg-boss.js'
import { approvalPluginId, consumer, installations, secretValue, writeApprovalRelease, writeDistribution } from './plugin-test-fixture.js'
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
  await page.getByRole('combobox', { name: /^(Organization|Kuruluş)$/u }).press('Enter')
  const document = page.waitForResponse(response => response.request().resourceType() === 'document' && response.url().startsWith(new URL('/admin/', page.url()).href))
  await page.getByRole('option', { name, exact: true }).click()
  return document
}

async function patch(page: Page, path: string, data: object, etag: string) {
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'wf_csrf')?.value ?? expect.unreachable('Missing browser CSRF cookie')
  return page.request.patch(new URL(path, page.url()).href, { data, headers: { 'If-Match': etag, 'X-WF-CSRF': csrf } })
}

async function choose(page: Page, field: string, option: string) {
  await page.getByRole('dialog').getByRole('combobox', { name: field }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

async function exercisePlatformTenancy(page: Page, pool: DatabasePool) {
  const dialog = page.getByRole('dialog')
  const open = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const nameField = dialog.getByRole('textbox', { name: 'Name', exact: true })
  const fillLimit = (limit: string, value: string) => dialog.getByRole('spinbutton', { name: limit, exact: true }).fill(value)
  const openInDialog = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
  const save = () => openInDialog('Save changes')
  const get = (path: string) => page.request.get(new URL(path, page.url()).href)
  const planPath = '/api/platform/v1/plans/fixture'

  await page.getByRole('link', { name: 'Platform plans' }).click()
  await open('Create plan')
  await dialog.getByRole('textbox', { name: 'Plan ID', exact: true }).fill('fixture')
  await nameField.fill('Fixture')
  await fillLimit('Member limit', '5')
  await fillLimit('Form limit', '0')
  await save()
  await browserExpect(page.getByRole('rowheader', { name: 'Fixture', exact: true })).toBeVisible()
  expect(await (await get(planPath)).json()).toMatchObject({ limits: { forms: 0, members: 5, customDomains: null } })

  await open('Edit Fixture')
  await browserExpect(dialog.getByRole('spinbutton', { name: 'Form limit', exact: true })).toHaveValue('0')
  const etag = (await get(planPath)).headers().etag ?? expect.unreachable('Missing plan revision')
  expect((await patch(page, planPath, { limits: { forms: 3 } }, etag)).status()).toBe(200)
  await fillLimit('Form limit', '9')
  await save()
  await browserExpect(dialog.getByRole('alert')).toContainText('This record changed')
  await openInDialog('Close')

  await open('Edit Fixture')
  await browserExpect(dialog.getByRole('spinbutton', { name: 'Form limit', exact: true })).toHaveValue('3')
  await nameField.fill('Standard')
  await fillLimit('Form limit', '')
  await save()
  await browserExpect(page.getByRole('rowheader', { name: 'Standard' })).toBeVisible()
  expect(await (await get(planPath)).json()).toMatchObject({ name: 'Standard', limits: { forms: null, members: 5 } })

  await open('Create plan')
  await dialog.getByRole('textbox', { name: 'Plan ID', exact: true }).fill('advanced')
  await nameField.fill('Advanced')
  await save()
  await browserExpect(page.getByRole('rowheader', { name: 'Advanced' })).toBeVisible()
  await page.getByRole('link', { name: 'Platform tenants' }).click()

  for (const [slug, name] of [['primary', 'Primary team'], ['other', 'Other team']] as const) {
    await open('Create organization')
    await nameField.fill(name)
    await dialog.getByRole('textbox', { name: 'Slug', exact: true }).fill(slug)
    if (slug === 'primary') {
      await choose(page, 'First owner', 'Invite by email')
      await dialog.getByRole('textbox', { name: 'Owner email address', exact: true }).fill('Owner@Example.test')
    } else {
      const [owner] = await pool.query("SELECT id FROM core.users WHERE email = 'owner@example.test'")
      if (typeof owner?.id !== 'string') expect.unreachable('Missing provisioned owner account')
      await dialog.getByRole('textbox', { name: 'Owner account ID', exact: true }).fill(owner.id)
    }
    await choose(page, 'Plan', 'Standard · fixture')
    const creation = page.waitForResponse(response => new URL(response.url()).pathname === '/api/platform/v1/tenants'
      && response.request().method() === 'POST', { timeout: 10_000 })
    await save()
    const result = await creation
    expect(result.status(), await result.text()).toBe(201)
    await browserExpect(page.getByRole('rowheader', { name })).toBeVisible()
  }

  const other = page.getByRole('row', { name: /Other team/ })
  await open('Edit Other team')
  await choose(page, 'Plan', 'Advanced · advanced')
  await choose(page, 'Status', 'Suspended')
  await save()
  await browserExpect(other.getByRole('cell', { name: 'Suspended' })).toBeVisible()
  await browserExpect(other.getByRole('cell', { name: 'advanced', exact: true })).toBeVisible()
  const tenants = v.object({ items: v.array(v.object({ id: v.string(), slug: v.string() })) }).parse(await (await get('/api/platform/v1/tenants')).json())
  const otherId = tenants.items.find(tenant => tenant.slug === 'other')?.id ?? expect.unreachable('Missing secondary tenant')
  expect(await (await get(`/api/platform/v1/tenants/${otherId}`)).json()).toMatchObject({ planId: 'advanced', status: 'suspended' })
  await vi.waitFor(async () => {
    expect(await pool.query(`
      SELECT o.dispatched_at IS NOT NULL AS dispatched, d.status, a.id IS NOT NULL AS audited
      FROM core.outbox o
      LEFT JOIN core.event_deliveries d ON d.event_id = o.id AND d.consumer = 'audit.audit-core-events'
      LEFT JOIN core.audit_log a ON a.source_event_id = o.id
      WHERE o.tenant_id = $1 AND o.type = 'tenant.suspended'
    `, [otherId])).toEqual([{ dispatched: true, status: 'finished', audited: true }])
  }, { timeout: 20_000, interval: 100 })

  await open('Edit Other team')
  await choose(page, 'Status', 'Active')
  await save()
  await browserExpect(other.getByRole('cell', { name: 'Active' })).toBeVisible()
  expect(await (await get(`/api/platform/v1/tenants/${otherId}`)).json()).toMatchObject({ planId: 'advanced', status: 'active' })
  return tenants.items.find(tenant => tenant.slug === 'primary')?.id ?? expect.unreachable('Missing primary tenant')
}

async function exercisePlatformOperations(page: Page, pool: DatabasePool, tenantId: string, setMigrationsReady: (ready: boolean) => void) {
  const dialog = page.getByRole('dialog')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByRole('link', { name: 'Platform plugins' }).click()
  const row = page.getByRole('row', { name: /fixture-permissions/u })
  await browserExpect(row).toContainText('Permission approval required')
  const review = () => button(`Details · ${approvalPluginId}`).click()
  const approve = () => dialog.getByRole('button', { name: 'Approve requested permissions' }).click()
  await review()
  await browserExpect(dialog.getByRole('heading', { name: 'New permissions' })).toBeVisible()
  await browserExpect(dialog.getByText('storage:own', { exact: true })).toHaveCount(2)
  const [plugin] = await pool.query('SELECT candidate_digest FROM core.plugin_installations WHERE plugin_id = $1', [approvalPluginId])
  const candidate = v.string().parse(plugin?.candidate_digest)
  await pool.query('UPDATE core.plugin_installations SET candidate_digest = $2 WHERE plugin_id = $1', [approvalPluginId, '0'.repeat(64)])
  await approve()
  await browserExpect(dialog.getByRole('alert')).toContainText('This record changed')
  expect(await pool.query("SELECT id FROM core.outbox WHERE type = 'plugin.permissions_approved'")).toEqual([])
  await dialog.getByRole('button', { name: 'Close' }).click()
  await pool.query('UPDATE core.plugin_installations SET candidate_digest = $2 WHERE plugin_id = $1', [approvalPluginId, candidate])
  await button('Refresh plugins').click()
  await review()
  await approve()
  await browserExpect(row).toContainText('Restart required')
  expect(await pool.query('SELECT permission_approval_digest FROM core.plugin_installations WHERE plugin_id = $1', [approvalPluginId]))
    .toEqual([{ permission_approval_digest: candidate }])

  const expectedDelivery = newId('job')
  const firstDelivery = newId('job')
  await pool.query(`
    INSERT INTO core.event_deliveries (id, tenant_id, consumer, event_id, generation, attempt, status, event)
    SELECT job.id, e.tenant_id, job.consumer, e.id, 0, 10, 'dead', e.payload
    FROM core.outbox e CROSS JOIN (VALUES ($2, 'core.browser-retry'), ($3, 'core.browser-other')) job(id, consumer)
    WHERE e.tenant_id = $1 AND e.type = 'tenant.created'
  `, [tenantId, expectedDelivery, firstDelivery])
  // Ask the real server for one row per page to exercise both independent cursors.
  await page.route(url => url.pathname === '/api/platform/v1/jobs', route => {
    const url = new URL(route.request().url())
    url.searchParams.set('limit', '1')
    return route.continue({ url: url.href })
  })
  await page.getByRole('link', { name: 'Platform jobs' }).click()
  const health = page.getByRole('region', { name: 'System health' })
  await browserExpect(health.getByText('Ready', { exact: true })).toHaveCount(4)
  setMigrationsReady(false)
  const degraded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/platform/v1/health' && response.status() === 503)
  await button('Refresh health').click()
  await degraded
  await browserExpect(health.getByText('Not ready', { exact: true })).toHaveCount(2)
  await browserExpect(health).toContainText('Database migrations')
  await browserExpect(health).not.toContainText('private browser health diagnostic')
  setMigrationsReady(true)
  await button('Refresh health').click()
  await browserExpect(health.getByText('Ready', { exact: true })).toHaveCount(4)

  const panel = page.getByRole('tabpanel')
  const more = () => panel.getByRole('button', { name: 'Load more' }).click()
  const queues = page.getByRole('tab', { name: 'Queues' })
  const deliveries = page.getByRole('tab', { name: 'Failed deliveries' })
  await browserExpect(panel.getByRole('rowheader')).toHaveCount(1)
  await more()
  await browserExpect(panel.getByRole('rowheader')).toHaveCount(2)
  await deliveries.click()
  await browserExpect(panel.getByRole('rowheader')).toHaveCount(1)
  await more()
  await browserExpect(panel.getByRole('rowheader', { name: expectedDelivery })).toBeVisible()
  await queues.click()
  await browserExpect(panel.getByRole('rowheader', { name: expectedDelivery })).toHaveCount(0)
  await deliveries.click()
  if (expectedDelivery < firstDelivery) await more()
  await button(`Retry · ${expectedDelivery}`).click()
  await browserExpect(dialog.getByText(expectedDelivery, { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Retry delivery', exact: true }).click()
  await browserExpect(page.getByRole('status').filter({ hasText: 'Retry scheduled' })).toBeVisible()
  await browserExpect(panel.getByRole('rowheader', { name: firstDelivery })).toBeVisible()
  await browserExpect(panel.getByRole('rowheader', { name: expectedDelivery })).toHaveCount(0)
  expect(await pool.query('SELECT generation, attempt FROM core.event_deliveries WHERE id = $1', [expectedDelivery]))
    .toEqual([{ generation: 1, attempt: 1 }])
  expect(await pool.query("SELECT id FROM core.outbox WHERE type = 'job.retry_requested' AND payload->'subject'->>'id' = $1", [expectedDelivery]))
    .toHaveLength(1)
  await page.unrouteAll()
}

async function exerciseAccessManagement(page: Page) {
  const dialog = page.getByRole('dialog')
  const submit = () => dialog.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('link', { name: 'Roles', exact: true }).click()
  await page.getByRole('button', { name: 'Create role' }).click()
  await dialog.getByLabel('Role key').fill('coordinator')
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Coordinator')
  await dialog.getByRole('checkbox', { name: 'forms:read', exact: true }).check()
  await submit()
  await browserExpect(page.getByRole('rowheader', { name: 'Coordinator', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit Coordinator' }).click()
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Project coordinator')
  await submit()
  await browserExpect(page.getByRole('rowheader', { name: 'Project coordinator' })).toBeVisible()

  await page.getByRole('link', { name: 'Workspaces' }).click()
  await page.getByRole('button', { name: 'Create workspace' }).click()
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Design studio')
  await submit()
  await page.getByRole('button', { name: 'Edit Design studio' }).click()
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Design operations')
  await submit()
  await page.getByRole('button', { name: 'Access grants Design operations' }).click()
  await browserExpect(dialog.getByRole('heading', { name: 'Access grants', exact: true, level: 2 })).toBeVisible()
  await browserExpect(page).toHaveTitle('Workspaces | WrongForm')
  await dialog.getByRole('button', { name: 'Add access grant' }).click()
  await choose(page, 'Principal ID', 'Project coordinator')
  await dialog.getByRole('checkbox', { name: 'forms:read', exact: true }).check()
  await submit()
  await browserExpect(dialog.getByRole('rowheader', { name: 'Project coordinator' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await dialog.getByRole('checkbox', { name: 'forms:edit', exact: true }).check()
  await submit()
  await browserExpect(dialog.getByRole('cell', { name: 'forms:edit, forms:read' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Edit', exact: true }).click()
  await dialog.getByRole('button', { name: 'Revoke' }).click()
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await browserExpect(dialog.getByText('No direct access grants')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Edit Design operations' }).click()
  await dialog.getByRole('button', { name: 'Archive' }).click()
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await browserExpect(page.getByRole('button', { name: 'Edit Design operations' })).toHaveCount(0)

  await page.getByRole('link', { name: 'API keys' }).click()
  await page.getByRole('button', { name: 'Create API key' }).click()
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Browser integration')
  await dialog.getByRole('checkbox', { name: 'tenant:read', exact: true }).check()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  const token = await dialog.getByRole('textbox', { name: 'New API key' }).inputValue()
  expect(token).toMatch(/^wf_live_/u)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await browserExpect(page.getByRole('rowheader', { name: 'Browser integration' })).toBeVisible()
  const listed = await page.request.get(new URL('/api/v1/api-keys', page.url()).href)
  expect(await listed.text()).not.toContain(token)
  expect(await page.evaluate(() => Object.values(localStorage))).not.toContain(token)
  await page.getByRole('button', { name: 'Revoke Browser integration' }).click()
  await dialog.getByRole('button', { name: 'Revoke', exact: true }).click()
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await browserExpect(page.getByRole('row', { name: /Browser integration/ })).toContainText('Revoked')
}

async function exerciseAuditFilters(page: Page, pool: DatabasePool, tenantId: string) {
  const actorId = newId('usr')
  const ids = Array.from({ length: 55 }, () => newId('aud'))
  await pool.query(`
    WITH sequence AS (
      INSERT INTO core.audit_seq (tenant_key, last_seq) VALUES ($1, cardinality($2::text[]))
      ON CONFLICT (tenant_key) DO UPDATE SET last_seq = audit_seq.last_seq + EXCLUDED.last_seq
      RETURNING last_seq
    )
    INSERT INTO core.audit_log (id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id)
    SELECT id, $1, last_seq - cardinality($2) + position,
      CASE WHEN position = 53 THEN '2025-01-15T21:00:00Z' ELSE '2025-01-15T20:00:00Z' END::timestamptz,
      jsonb_build_object('type', 'user', 'id', CASE WHEN position = 54 THEN 'other' ELSE $3::text END),
      CASE WHEN position = 52 THEN 'role.deleted' ELSE 'role.updated' END,
      'role', CASE WHEN position = 55 THEN 'other' ELSE 'audit fixture' END
    FROM sequence CROSS JOIN unnest($2::text[]) WITH ORDINALITY AS fixture(id, position)
  `, [tenantId, ids, actorId])

  const form = page.getByRole('group', { name: 'Audit filters' })
  const action = form.getByLabel('Action', { exact: true })
  const apply = page.getByRole('button', { name: 'Apply filters' })
  const more = page.getByRole('button', { name: 'Load more' })
  const from = form.getByLabel('From (local time)')
  const auditRequest = () => page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/audit')
  await action.fill(' role.updated ')
  await form.getByRole('combobox', { name: 'Actor type' }).click()
  await page.getByRole('option', { name: 'User', exact: true }).click()
  await form.getByLabel('Actor ID').fill(actorId)
  await form.getByLabel('Subject type').fill('role')
  await form.getByLabel('Subject ID').fill('audit fixture')
  await from.fill('2025-01-15T14:00')
  await form.getByLabel('Before (local time)').fill('2025-01-15T16:00')
  const first = auditRequest()
  await apply.click()
  const request = await first
  const query = new URL(request.url()).searchParams
  const filter = query.get('filter')
  expect(JSON.parse(filter ?? 'null')).toEqual({ actor: { type: 'user', id: actorId }, subject: { type: 'role', id: 'audit fixture' },
    action: 'role.updated', from: '2025-01-15T19:00:00.000Z', to: '2025-01-15T21:00:00.000Z' })
  expect(query.has('cursor')).toBe(false)
  expect(request.headers()['x-wf-tenant']).toBe(tenantId)
  await browserExpect(page.getByRole('rowheader', { name: 'role.updated', exact: true })).toHaveCount(50)

  await action.fill('role.deleted')
  const continuation = auditRequest()
  await more.click()
  const next = new URL((await continuation).url()).searchParams
  expect(next.get('filter')).toBe(filter)
  expect(next.get('cursor')).toBeTruthy()
  await browserExpect(page.getByRole('rowheader', { name: 'role.updated', exact: true })).toHaveCount(51)
  await browserExpect(more).toHaveCount(0)
  await from.fill('2025-01-15T17:00')
  await apply.click()
  await browserExpect(page.getByRole('alert')).toContainText('Enter valid audit filters')
  await browserExpect(page.getByRole('rowheader', { name: 'role.updated', exact: true })).toHaveCount(51)
  await from.fill('2025-01-15T14:00')
  await apply.click()
  await browserExpect(page.getByRole('rowheader', { name: 'role.deleted', exact: true })).toHaveCount(1)
  await browserExpect(page.getByRole('rowheader', { name: 'role.updated', exact: true })).toHaveCount(0)
  await browserExpect(more).toHaveCount(0)
  await action.fill('role.archived')
  await apply.click()
  await browserExpect(page.getByText('No audit events match these filters')).toBeVisible()
  const cleared = auditRequest()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  expect(new URL((await cleared).url()).search).toBe('')
  await browserExpect(action).toHaveValue('')
  await browserExpect(form.getByRole('combobox', { name: 'Actor type' })).toHaveText('Any actor type')
}

async function exercisePluginManagement(page: Page) {
  const dialog = page.getByRole('dialog')
  const details = (name = 'Fixture configuration') => page.getByRole('button', { name: `Details · ${name}`, exact: true }).click()
  const configure = () => dialog.getByRole('button', { name: 'Configure plugin' }).click()
  const enabled = dialog.getByRole('checkbox', { name: 'Enable in this organization' })
  const save = () => dialog.getByRole('button', { name: 'Save changes' }).click()
  const close = () => dialog.getByRole('button', { name: 'Close' }).click()
  const limit = dialog.getByRole('spinbutton', { name: 'limit' })
  const path = `/api/v1/plugins/${consumer}`
  const get = (path: string) => page.request.get(new URL(path, page.url()).href)

  await details()
  await browserExpect(dialog.getByText('fixture-middle', { exact: true })).toBeVisible()
  await configure()
  await enabled.check()
  await save()
  await browserExpect(dialog.getByRole('alert')).toContainText('Enable the required plugins')
  await close()
  for (const name of ['Fixture base', 'Fixture middle']) {
    await details(name)
    await configure()
    await enabled.check()
    await save()
    await browserExpect(dialog).toHaveCount(0)
  }
  await details()
  await configure()
  await enabled.check()
  await dialog.getByRole('checkbox', { name: 'Set organization value · limit' }).check()
  await limit.fill('3')
  await save()
  await browserExpect(dialog).toHaveCount(0)
  expect(await (await get(`${path}/evidence`)).json()).toEqual({ limit: 3, secretSet: false })

  await details()
  await configure()
  await browserExpect(limit).toHaveValue('3')
  const etag = (await get(path)).headers().etag ?? expect.unreachable('Missing plugin revision')
  expect((await patch(page, path, { config: { limit: 5 } }, etag)).status()).toBe(200)
  await limit.fill('6')
  await save()
  await browserExpect(dialog.getByRole('alert')).toContainText('This record changed')
  expect(await (await get(path)).json()).toMatchObject({ config: { limit: 5 } })
  await close()

  await details()
  await dialog.getByRole('button', { name: 'Edit configuration JSON' }).click()
  await dialog.getByRole('textbox', { name: 'Configuration JSON' }).fill('{')
  await save()
  await browserExpect(dialog.getByRole('alert')).toBeVisible()
  await dialog.getByRole('textbox', { name: 'Configuration JSON' }).fill('{"limit":7}')
  await save()
  await browserExpect(dialog).toHaveCount(0)

  await details()
  await dialog.getByRole('button', { name: 'Set secret · Provider key' }).click()
  const secret = dialog.getByLabel('New secret value')
  await browserExpect(secret).toHaveAttribute('type', 'password')
  await secret.fill(secretValue)
  await dialog.getByRole('button', { name: 'Set secret', exact: true }).click()
  await browserExpect(dialog).toHaveCount(0)
  expect(await (await get(`${path}/evidence`)).json()).toEqual({ limit: 7, secretSet: true })
  expect(await (await get(path)).text()).not.toContain(secretValue)
  await details()
  await browserExpect(dialog.getByText('Set', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Set secret · Provider key' }).click()
  await browserExpect(secret).toHaveValue('')
  await close()

  await details()
  await configure()
  await enabled.uncheck()
  await save()
  await browserExpect(dialog).toHaveCount(0)
  expect(await (await get(path)).json()).toMatchObject({ enabled: false, configuredEnabled: false })
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('uses the compiled admin through real HTTP for identity, tenant access and platform operations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-admin-browser-'))
  try {
    await installAuthPlugins(directory, auth)
    await addPackage(directory, example, ['http:routes', 'hooks:form.beforePublish', 'events:subscribe:tenant.created'])
    await addPackage(directory, audit, ['audit:capture'])
    await writeDistribution(directory)
    const initialRelease = await writeApprovalRelease(join(directory, 'initial-release'), '1.0.0')
    const upgrade = await writeApprovalRelease(directory, '1.1.0', true)
    await withTestDatabase(async ({ pool, url }) => {
      const masterKey = Buffer.alloc(32, 52)
      const connection = identityDatabase(pool, ['migrations', 'outbox', 'jobs', 'tenancy', 'plugins'])
      let migrationsReady = true
      const database: DatabasePools = { ...connection, async withPlatform(operation, run) {
        if (!migrationsReady && operation === 'migrations') throw new Error('private browser health diagnostic')
        return connection.withPlatform(operation, run)
      } }
      const queue = new PostgresJobQueue(url, () => {})
      const send = vi.fn<(message: { readonly to: unknown; readonly template: string; readonly data: Readonly<Record<string, unknown>> }) => Promise<Record<string, never>>>(async () => ({}))
      const hookLogger = { warn() {}, error() {} }
      const initial = await createWrongformKernel({ ...initialRelease, database, installationPool: pool, hookLogger })
      try { expect(initial.plugins.status(approvalPluginId)).toEqual({ state: 'ready' }) } finally { await initial.stop() }
      const plugins = [...auth, audit, example, ...installations, ...upgrade.plugins]
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), closeInfrastructure: () => queue.close(),
        corePackages: new Map(plugins.filter(plugin => plugin.trust === 'core').map(plugin => [plugin.id, plugin.package])), hookLogger,
        config: { publicUrl: 'http://127.0.0.1', database: { url, platformUrl: url }, masterKey: masterKey.toString('base64'), storage: { default: 'local' }, plugins },
        platformNotify: { send }, platformPluginConfig: { [consumer]: { host: 'platform.fixture' } }, http: { hostname: '127.0.0.1', port: 0,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)) },
      })
      try {
        await pool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO wrongform_platform')
        await queue.ensureQueue('evt.core.browser-retry')
        await pool.query(`INSERT INTO core.users (id, name, email, password_hash, is_platform_admin) VALUES
          ($1, 'Operator', 'operator@example.test', $3, true), ($2, 'Editor', 'editor@example.test', $3, false)`,
        [newId('usr'), newId('usr'), await hashPassword(password)])
        const base = `http://127.0.0.1:${server.address?.port ?? expect.unreachable('Missing admin listener')}`
        const auditProbe = await createManagementAuditProbe(base, pool)
        function linkFrom(template: string, recipient: string) {
          const value = send.mock.calls.findLast(([message]) => message.template === template && message.to === recipient)?.[0].data.url
          if (typeof value !== 'string') throw new Error(`Missing ${template} delivery`)
          const link = new URL(value)
          return base + link.pathname + link.search + link.hash
        }
        const browser = await chromium.launch()
        try {
          const operatorContext = await browser.newContext({ locale: 'en-US' })
          const operator = await operatorContext.newPage()
          auditProbe.watch(operator)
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

          const tenantId = await exercisePlatformTenancy(operator, pool)
          await vi.waitFor(() => expect(linkFrom('invite', 'owner@example.test')).toContain('/admin/invitations/accept#'), { timeout: 7_000 })
          const expiredLink = linkFrom('invite', 'owner@example.test')
          const ownerInvitation = `/api/platform/v1/tenants/${tenantId}/owner-invitation`
          expect(await (await operator.request.get(base + ownerInvitation)).json()).toEqual({ pending: true })
          expect(await pool.query('SELECT status FROM core.memberships WHERE tenant_id = $1', [tenantId])).toEqual([{ status: 'invited' }])
          await pool.query("UPDATE core.memberships SET invite_expires_at = statement_timestamp() - interval '1 second' WHERE tenant_id = $1", [tenantId])
          await operator.getByRole('button', { name: 'Edit Primary team', exact: true }).click()
          const renewedResponse = operator.waitForResponse(response => response.url() === base + ownerInvitation && response.request().method() === 'POST')
          await operator.getByRole('button', { name: 'Resend owner invitation', exact: true }).click()
          const renewed = await renewedResponse
          expect(renewed.status()).toBe(201)
          const retryKey = renewed.request().headers()['idempotency-key'] ?? expect.unreachable('Missing resend retry key')
          const csrf = (await operator.context().cookies()).find(cookie => cookie.name === 'wf_csrf')?.value ?? expect.unreachable('Missing browser CSRF cookie')
          const replay = await operator.request.post(base + ownerInvitation, { headers: { 'X-WF-CSRF': csrf, 'Idempotency-Key': retryKey } })
          expect(replay.status()).toBe(201)
          auditProbe.recordNoChange('post', replay)
          expect(await replay.json()).toEqual(await renewed.json())
          expect(await pool.query("SELECT id FROM core.outbox WHERE tenant_id = $1 AND type = 'member.invited'", [tenantId])).toHaveLength(2)
          await browserExpect(operator.getByRole('dialog').getByRole('status')).toContainText('Owner invitation queued.')
          await vi.waitFor(() => expect(linkFrom('invite', 'owner@example.test')).not.toBe(expiredLink), { timeout: 7_000 })
          await operator.getByRole('button', { name: 'Close', exact: true }).click()
          const staleToken = new URL(expiredLink).hash.slice(1)
          const staleInvitation = await operator.request.post(`${base}/api/v1/invitations/${staleToken}/accept`)
          expect(staleInvitation.status()).toBe(404)
          auditProbe.recordNoChange('post', staleInvitation)

          const memberContext = await browser.newContext({ locale: 'en-US', timezoneId: 'America/New_York', viewport: { width: 390, height: 844 } })
          const member = await memberContext.newPage()
          auditProbe.watch(member)
          member.on('pageerror', error => errors.push(error))
          await member.goto(`${base}/admin/login`)
          await member.getByRole('link', { name: 'Sign in with an email link' }).click()
          await member.getByLabel('Email address').fill('owner@example.test')
          await member.getByRole('button', { name: 'Send link' }).click()
          await vi.waitFor(() => expect(linkFrom('magic-link', 'owner@example.test')).toContain('/api/v1/auth/magic-link/'), { timeout: 7_000 })
          await member.goto(linkFrom('magic-link', 'owner@example.test'))
          await member.getByRole('button', { name: 'Sign in', exact: true }).click()
          await browserExpect(heading(member, 'Overview')).toBeVisible()
          await browserExpect(heading(member, 'Other team')).toBeVisible()
          const before = await (await member.request.get(base + '/api/v1/me')).json()
          expect(before).toMatchObject({ activeTenantId: expect.stringMatching(/^tnt_/u), memberships: [{ tenantSlug: 'other' }] })
          await member.goto(linkFrom('invite', 'owner@example.test'))
          await member.getByRole('button', { name: 'Accept invitation' }).click()
          await browserExpect(heading(member, 'Invitation accepted')).toBeVisible()
          expect(await (await operator.request.get(base + ownerInvitation)).json()).toEqual({ pending: false })
          const closedInvitation = await operator.request.post(base + ownerInvitation, { headers: { 'X-WF-CSRF': csrf } })
          expect(closedInvitation.status()).toBe(409)
          auditProbe.recordNoChange('post', closedInvitation)
          await pool.query(`INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, $2, true)`, [tenantId, example.id])
          await operator.reload()
          await browserExpect(operator.getByRole('rowheader', { name: 'Primary team' })).toBeVisible()
          await exercisePlatformOperations(operator, pool, tenantId, ready => { migrationsReady = ready })
          await operator.getByRole('button', { name: 'Sign out' }).click()
          await signIn(operator, 'operator@example.test')
          await operator.getByLabel('Verification code').fill(recovery)
          await operator.getByRole('button', { name: 'Verify', exact: true }).click()
          await browserExpect(heading(operator, 'Overview')).toBeVisible()
          expect(new URL(operator.url()).pathname).toBe('/admin/platform')
          await browserExpect(operator.getByText('Platform health', { exact: true })).toBeVisible()
          await browserExpect(operator.getByRole('link', { name: 'Organization', exact: true })).toHaveCount(0)
          const accountDetails = operator.getByRole('button', { name: 'Account details', exact: true })
          await accountDetails.click()
          await browserExpect(operator.getByRole('dialog').getByText(/^usr_/u)).toBeVisible()
          await operator.keyboard.press('Escape')
          await browserExpect(accountDetails).toBeFocused()
          expect(await operator.evaluate(() => Object.keys(localStorage))).toEqual([])

          await member.goto(`${base}/admin/settings/plugins`)
          await browserExpect(heading(member, 'Plugins')).toBeVisible()
          await browserExpect(member.getByRole('combobox', { name: 'Organization' })).toHaveText('Other team')
          const primaryDocument = await selectOrganization(member, 'Primary team')
          expect(await primaryDocument.text()).toContain('@wrongform/plugin-example-hello/builder')
          await browserExpect(heading(member, 'Plugins')).toBeVisible()
          await browserExpect(member.getByRole('rowheader', { name: /Hello example/u })).toBeVisible()
          await exercisePluginManagement(member)
          const mobileMenu = member.getByRole('button', { name: /^(Open navigation|Gezinmeyi aç)$/u })
          await mobileMenu.focus()
          await member.keyboard.press('Enter')
          await browserExpect(member.getByRole('dialog', { name: 'Administration' })).toBeVisible()
          await member.keyboard.press('Escape')
          await browserExpect(mobileMenu).toBeFocused()
          await mobileMenu.click()
          await member.getByRole('link', { name: 'Organization', exact: true }).click()
          await browserExpect(heading(member, 'Primary team')).toBeVisible()
          await member.getByRole('textbox', { name: 'Time zone', exact: true }).fill('Europe/Istanbul')
          await member.getByRole('button', { name: 'Save changes' }).click()
          await browserExpect(member.getByText('Changes saved.')).toBeVisible()
          const stale = await member.context().newPage()
          await stale.goto(`${base}/admin/settings/general`)
          await browserExpect(stale.getByRole('textbox', { name: 'Time zone', exact: true })).toHaveValue('Europe/Istanbul')
          await member.getByRole('textbox', { name: 'Time zone', exact: true }).fill('Europe/Tallinn')
          await member.getByRole('button', { name: 'Save changes' }).click()
          await browserExpect(member.getByText('Changes saved.')).toBeVisible()
          await stale.getByRole('textbox', { name: 'Name', exact: true }).fill('Stale settings')
          await stale.getByRole('button', { name: 'Save changes' }).click()
          await browserExpect(stale.getByRole('alert')).toContainText('This record changed')
          await stale.getByRole('button', { name: 'Reload settings' }).click()
          await browserExpect(stale.getByRole('textbox', { name: 'Time zone', exact: true })).toHaveValue('Europe/Tallinn')
          await member.goBack()
          await browserExpect(heading(member, 'Plugins')).toBeVisible()
          await mobileMenu.click()
          await member.getByRole('link', { name: 'Audit history' }).click()
          await browserExpect(member.getByRole('rowheader', { name: 'tenant.created' })).toBeVisible()
          await member.getByRole('textbox', { name: 'Action', exact: true }).fill('tenant.created')
          await member.getByRole('button', { name: 'Apply filters' }).click()
          const otherDocument = await selectOrganization(member, 'Other team')
          expect(await otherDocument.text()).not.toContain('@wrongform/plugin-example-hello/builder')
          await browserExpect(member.getByRole('combobox', { name: 'Organization' })).toHaveText('Other team')
          await browserExpect(member.getByRole('textbox', { name: 'Action', exact: true })).toHaveValue('')
          await stale.getByRole('textbox', { name: 'Name', exact: true }).fill('Wrong tenant')
          await stale.getByRole('button', { name: 'Save changes' }).click()
          await browserExpect(stale.getByRole('alert')).toContainText('The active organization changed')
          expect(await pool.query(`SELECT name FROM core.tenants ORDER BY slug`)).toEqual([{ name: 'Other team' }, { name: 'Primary team' }])
          await stale.close()
          await selectOrganization(member, 'Primary team')
          await browserExpect(member.getByRole('combobox', { name: 'Organization' })).toHaveText('Primary team')
          await member.setViewportSize({ width: 1366, height: 900 })
          await exerciseAccessManagement(member)
          await member.getByRole('link', { name: 'Audit history' }).click()
          await browserExpect(heading(member, 'Audit history')).toBeVisible()
          await exerciseAuditFilters(member, pool, tenantId)
          await member.setViewportSize({ width: 390, height: 844 })
          await member.getByRole('combobox', { name: 'Language' }).click()
          await member.getByRole('option', { name: 'Türkçe' }).click()
          await browserExpect(heading(member, 'Denetim geçmişi')).toBeVisible()
          await browserExpect(member.getByRole('button', { name: 'Filtreleri uygula' })).toBeVisible()
          await browserExpect(member.locator('html')).toHaveAttribute('lang', 'tr')
          await member.reload()
          await browserExpect(heading(member, 'Denetim geçmişi')).toBeVisible()
          expect(await member.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390)

          await mobileMenu.click()
          await member.getByRole('link', { name: 'Üyeler', exact: true }).click()
          await member.getByRole('button', { name: 'Üye davet et' }).click()
          const invite = member.getByRole('dialog')
          await invite.getByLabel('E-posta adresi').fill('editor@example.test')
          await choose(member, 'Rol', 'Project coordinator')
          await invite.getByRole('button', { name: 'Üye davet et' }).click()
          await browserExpect(member.getByRole('rowheader', { name: 'editor@example.test' })).toBeVisible()
          await member.getByRole('button', { name: 'Düzenle editor@example.test' }).click()
          await choose(member, 'Rol', 'Editor')
          await member.getByRole('dialog').getByRole('button', { name: 'Değişiklikleri kaydet' }).click()
          await browserExpect(member.getByRole('row', { name: /editor@example.test/ })).toContainText('Editor')
          const [editorRole] = await pool.query(`SELECT id FROM core.roles WHERE tenant_id = $1 AND key = 'editor'`, [tenantId])
          const editor = await browser.newPage({ locale: 'en-US' })
          auditProbe.watch(editor)
          await vi.waitFor(() => expect(linkFrom('invite', 'editor@example.test')).toContain('/admin/invitations/accept#'), { timeout: 7_000 })
          await editor.goto(linkFrom('invite', 'editor@example.test'))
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
          await vi.waitFor(() => expect(linkFrom('magic-link', 'editor@example.test')).toContain('/api/v1/auth/magic-link/'), { timeout: 7_000 })
          await editor.goto(linkFrom('magic-link', 'editor@example.test'))
          await editor.getByRole('button', { name: 'Sign in', exact: true }).click()
          await browserExpect(heading(editor, 'Overview')).toBeVisible()
          await browserExpect(heading(editor, 'Primary team')).toBeVisible()
          await browserExpect(editor.getByRole('link', { name: 'Platform plans' })).toHaveCount(0)
          await editor.goto(`${base}/admin/platform/plans`)
          await browserExpect(heading(editor, 'You don’t have access to this page')).toBeVisible()
          await editor.goto(`${base}/admin/platform/tenants`)
          await browserExpect(heading(editor, 'You don’t have access to this page')).toBeVisible()
          for (const [path, label] of [['plugins', 'Platform plugins'], ['jobs', 'Platform jobs']] as const) {
            await browserExpect(editor.getByRole('link', { name: label })).toHaveCount(0)
            await editor.goto(`${base}/admin/platform/${path}`)
            await browserExpect(heading(editor, 'You don’t have access to this page')).toBeVisible()
          }
          await browserExpect(editor.getByRole('link', { name: 'Plugins' })).toHaveCount(0)
          await editor.goto(`${base}/admin/settings/plugins`)
          await browserExpect(heading(editor, 'You don’t have access to this page')).toBeVisible()
          const viewerRole = newId('rol')
          await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1, $2, 'plugin-viewer', 'Plugin viewer', ARRAY['plugins:read','forms:read'])`, [viewerRole, tenantId])
          await pool.query(`UPDATE core.memberships SET role_id = $1 WHERE tenant_id = $2 AND role_id = $3`, [viewerRole, tenantId, String(editorRole?.id)])
          await editor.reload()
          await editor.getByRole('button', { name: 'Details · Fixture configuration' }).click()
          const viewer = editor.getByRole('dialog')
          await browserExpect(viewer.getByText('fixture-middle', { exact: true })).toBeVisible()
          await browserExpect(viewer.getByRole('button', { name: 'Configure plugin' })).toHaveCount(0)
          await browserExpect(viewer.getByRole('button', { name: 'Edit configuration JSON' })).toHaveCount(0)
          await browserExpect(viewer.getByRole('button', { name: 'Set secret · Provider key' })).toHaveCount(0)
          await editor.goto(`${base}/admin/forms`)
          await browserExpect(heading(editor, 'Forms')).toBeVisible()
          await browserExpect(editor.getByRole('button', { name: 'New form' })).toHaveCount(0)
          const readerForm = newId('frm')
          const readerTitle = 'A'.repeat(200)
          await pool.query(`
            INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
            SELECT $2, w.tenant_id, w.id, $4, 'read-only-form', 'draft', $3::jsonb, u.id
            FROM core.workspaces w CROSS JOIN core.users u
            WHERE w.tenant_id = $1 AND w.parent_id IS NULL AND u.email = 'editor@example.test'
          `, [tenantId, readerForm, emptySchema('en'), readerTitle])
          await editor.setViewportSize({ width: 390, height: 844 })
          await editor.goto(`${base}/admin/forms/${readerForm}`)
          await browserExpect(heading(editor, readerTitle)).toBeVisible()
          await browserExpect(editor.getByRole('button', { name: 'Change name' })).toHaveCount(0)
          expect(await editor.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)

          const managementDialog = member.getByRole('dialog')
          await member.getByRole('button', { name: 'Düzenle editor@example.test' }).click()
          await managementDialog.getByRole('button', { name: 'Üyeyi kaldır' }).click()
          const removed = member.waitForResponse(response => response.request().method() === 'DELETE' &&
            new URL(response.url()).pathname.startsWith('/api/v1/members/'))
          await managementDialog.getByRole('button', { name: 'Onayla' }).click()
          expect((await removed).status()).toBe(204)
          await browserExpect(managementDialog).toHaveCount(0)
          await browserExpect(member.getByRole('rowheader', { name: 'editor@example.test' })).toHaveCount(0)
          await mobileMenu.click()
          await member.getByRole('link', { name: 'Roller', exact: true }).click()
          await member.getByRole('button', { name: 'Düzenle Project coordinator' }).click()
          await managementDialog.getByRole('button', { name: 'Arşivle' }).click()
          const archived = member.waitForResponse(response => response.request().method() === 'DELETE' &&
            new URL(response.url()).pathname.startsWith('/api/v1/roles/'))
          await managementDialog.getByRole('button', { name: 'Onayla' }).click()
          expect((await archived).status()).toBe(204)
          await browserExpect(managementDialog).toHaveCount(0)
          await browserExpect(member.getByRole('rowheader', { name: 'Project coordinator' })).toHaveCount(0)
          await auditProbe.verify(tenantId)
          await mobileMenu.click()
          await member.getByRole('link', { name: 'Genel bakış', exact: true }).click()
          await browserExpect(member.getByRole('heading', { name: 'Primary team', exact: true })).toBeVisible()
          await selectOrganization(member, 'Other team')
          await browserExpect(member.getByRole('heading', { name: 'Other team', exact: true })).toBeVisible()

          const previousLink = linkFrom('magic-link', 'owner@example.test')
          const picker = await browser.newPage({ locale: 'en-US', viewport: { width: 390, height: 844 } })
          picker.on('pageerror', error => errors.push(error))
          await picker.goto(`${base}/admin/login`)
          await picker.getByRole('link', { name: 'Sign in with an email link' }).click()
          await picker.getByLabel('Email address').fill('owner@example.test')
          await picker.getByRole('button', { name: 'Send link' }).click()
          await vi.waitFor(() => expect(linkFrom('magic-link', 'owner@example.test')).not.toBe(previousLink), { timeout: 7_000 })
          await picker.goto(linkFrom('magic-link', 'owner@example.test'))
          await picker.getByRole('button', { name: 'Sign in', exact: true }).click()
          await browserExpect(heading(picker, 'Choose a workspace')).toBeVisible()
          expect(await (await picker.request.get(base + '/api/v1/me')).json()).toMatchObject({ activeTenantId: null })
          const choice = picker.getByRole('button', { name: 'Primary team', exact: true })
          await choice.focus()
          await picker.keyboard.press('Enter')
          await browserExpect(heading(picker, 'Primary team')).toBeVisible()
          expect(await picker.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
          await browserExpect(picker.getByRole('link', { name: 'Platform administration' })).toHaveCount(0)

          await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
            SELECT $1, t.id, u.id, r.id, 'active' FROM core.tenants t
            JOIN core.roles r ON r.tenant_id = t.id AND r.key = 'owner'
            CROSS JOIN core.users u WHERE t.slug = 'other' AND u.email = 'operator@example.test'`, [newId('mem')])
          await operator.goto(`${base}/admin/`)
          await browserExpect(heading(operator, 'Other team')).toBeVisible()
          await browserExpect(operator.getByRole('link', { name: 'Platform plans' })).toHaveCount(0)
          await accountDetails.click()
          await operator.getByRole('dialog').getByRole('link', { name: 'Platform administration' }).click()
          await browserExpect(heading(operator, 'Platform administration')).toBeVisible()
          await operator.getByRole('link', { name: 'Back to workspace' }).click()
          await browserExpect(heading(operator, 'Other team')).toBeVisible()

          await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
            SELECT item.id, t.id, w.id, item.title, item.slug, item.status, $2::text::jsonb, u.id
            FROM pg_catalog.jsonb_to_recordset($1::text::jsonb) AS item(id text, tenant text, title text, slug text, status text)
            JOIN core.tenants t ON t.slug = item.tenant
            JOIN core.workspaces w ON w.tenant_id = t.id AND w.parent_id IS NULL
            CROSS JOIN core.users u WHERE u.email = 'operator@example.test'`, [JSON.stringify([
            { id: newId('frm'), tenant: 'other', title: 'Travel request', slug: 'travel-request', status: 'draft' },
            { id: newId('frm'), tenant: 'other', title: 'Travel archive', slug: 'travel-archive', status: 'closed' },
            { id: newId('frm'), tenant: 'primary', title: 'Private request', slug: 'private-request', status: 'draft' },
          ]), JSON.stringify(emptySchema('en'))])
          await operator.getByRole('link', { name: 'Forms', exact: true }).click()
          await browserExpect(heading(operator, 'Forms')).toBeVisible()
          await browserExpect(operator.getByRole('rowheader', { name: /Travel request/u })).toBeVisible()
          await browserExpect(operator.getByRole('rowheader', { name: /Private request/u })).toHaveCount(0)
          await operator.getByLabel('Search forms').fill('travel')
          await operator.getByRole('combobox', { name: 'Status' }).click()
          await operator.getByRole('option', { name: 'Closed', exact: true }).click()
          await operator.getByRole('button', { name: 'Search', exact: true }).click()
          await browserExpect(operator.getByRole('rowheader', { name: /Travel archive/u })).toBeVisible()
          await browserExpect(operator.getByRole('rowheader', { name: /Travel request/u })).toHaveCount(0)
          await operator.getByRole('button', { name: 'Clear filters' }).click()
          await browserExpect(operator.getByRole('rowheader', { name: /Travel request/u })).toBeVisible()

          const newForm = operator.getByRole('button', { name: 'New form' })
          await newForm.focus()
          await operator.keyboard.press('Enter')
          const createDialog = operator.getByRole('dialog', { name: 'New form' })
          const formName = createDialog.getByRole('textbox', { name: 'Form name' })
          await browserExpect(formName).toBeFocused()
          await formName.fill('Equipment request')
          const createDraft = createDialog.getByRole('button', { name: 'Create draft' })
          await browserExpect(createDraft).toBeEnabled()
          await browserExpect(createDialog.getByRole('combobox', { name: 'Location' })).toHaveCount(0)
          const lostResponse = () => operator.route('**/api/v1/forms', async route => {
            const response = await route.fetch()
            expect(response.status()).toBe(201)
            await route.abort()
          }, { times: 1 })
          await lostResponse()
          await formName.press('Enter')
          await browserExpect(createDialog.getByRole('alert')).toBeVisible()
          await createDraft.click()
          await browserExpect(createDialog).toHaveCount(0)
          await browserExpect(newForm).toBeFocused()
          await browserExpect(operator.getByText('Draft created for Equipment request.')).toBeVisible()
          await browserExpect(operator.getByRole('row', { name: /Equipment request.*Draft/u })).toHaveCount(1)
          expect(await pool.query("SELECT COUNT(*)::integer AS count FROM core.forms WHERE title = 'Equipment request'")).toEqual([{ count: 1 }])

          await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name, parent_id)
            SELECT $1, w.tenant_id, 'Finance', w.id FROM core.workspaces w
            JOIN core.tenants t ON t.id = w.tenant_id WHERE t.slug = 'other' AND w.parent_id IS NULL`, [newId('ws')])
          await newForm.click()
          const location = createDialog.getByRole('combobox', { name: 'Location' })
          await location.click()
          await browserExpect(operator.getByRole('option', { name: 'Finance', exact: true })).toBeVisible()
          await browserExpect(operator.getByRole('option')).toHaveCount(2)
          await operator.getByRole('option', { name: 'Finance', exact: true }).click()
          await formName.fill('Travel expenses')
          await createDraft.click()
          await browserExpect(operator.getByText('Draft created for Travel expenses.')).toBeVisible()
          expect(await pool.query(`SELECT w.name FROM core.forms f JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id
            WHERE f.title = 'Travel expenses'`)).toEqual([{ name: 'Finance' }])

          await operator.getByRole('link', { name: 'Equipment request', exact: true }).click()
          await browserExpect(heading(operator, 'Equipment request')).toBeVisible()
          await browserExpect(operator.getByRole('link', { name: 'Forms', exact: true })).toHaveAttribute('aria-current', 'page')
          const parallelEdit = await operator.context().newPage()
          try {
            await parallelEdit.goto(operator.url())
            const changeName = (page: Page) => page.getByRole('button', { name: 'Change name', exact: true })
            const title = (page: Page) => page.getByRole('textbox', { name: 'Form name', exact: true })
            const save = (page: Page) => page.getByRole('button', { name: 'Save changes', exact: true })
            await changeName(parallelEdit).click()
            await changeName(operator).click()
            await browserExpect(title(operator)).toBeFocused()
            await title(operator).fill('Equipment checkout')
            await title(operator).press('Enter')
            await browserExpect(heading(operator, 'Equipment checkout')).toBeVisible()
            await browserExpect(changeName(operator)).toBeFocused()
            await browserExpect(operator.getByText('equipment-request', { exact: true })).toBeVisible()
            await title(parallelEdit).fill('Stale name')
            await save(parallelEdit).click()
            await browserExpect(parallelEdit.getByRole('alert')).toContainText('This record changed')
            await parallelEdit.getByRole('button', { name: 'Load latest name' }).click()
            await browserExpect(heading(parallelEdit, 'Equipment checkout')).toBeVisible()
          } finally { await parallelEdit.close() }
          await operator.getByRole('link', { name: 'Back to forms' }).click()
          await browserExpect(operator.getByRole('link', { name: 'Equipment checkout', exact: true })).toBeVisible()
          expect(errors).toEqual([])
        } finally { await browser.close() }
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 95_000)
