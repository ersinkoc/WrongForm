import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { startConfiguredServer } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { PostgresJobQueue, postgresOutboxSubscriber, postgresRealtimeSubscriber } from './pg-boss.js'
import { withTestDatabase } from './test-database.js'

const fields = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.1.0', trust: 'core' } as const

async function localPort() {
  const listener = createServer().listen(0, '127.0.0.1')
  try {
    await once(listener, 'listening')
    const address = listener.address()
    if (!address || typeof address === 'string') throw new Error('Expected an available local TCP port')
    return address.port
  } finally { await listener[Symbol.asyncDispose]() }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens, edits and reloads a real form in the workspace builder', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-builder-editor-'))
  try {
    await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
    await symlink(fileURLToPath(new URL('../../../plugins/core-fields/', import.meta.url)), join(directory, 'node_modules', fields.package), 'junction')
    const { id, ...locked } = fields
    await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: { [id]: { ...locked, permissions: [] } } }))

    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const masterKey = Buffer.alloc(32, 54)
      const { database, tenantId, formId, roleId, cookie } = await seedRealtimeForm(pool, masterKey)
      const port = await localPort()
      const origin = `http://127.0.0.1:${port}`
      const queue = new PostgresJobQueue(url, () => {})
      const server = await startConfiguredServer({
        directory, database, installationPool: pool, queue, subscribe: postgresOutboxSubscriber(url), realtime: postgresRealtimeSubscriber(url),
        closeInfrastructure: () => queue.close(), hookLogger: { warn() {}, error() {} }, corePackages: new Map([[id, fields.package]]),
        config: { publicUrl: origin, mode: 'api', database: { url }, storage: { default: 'local' }, masterKey: masterKey.toString('base64'), plugins: [fields] },
        http: {
          hostname: '127.0.0.1', port,
          adminDirectory: fileURLToPath(new URL('../../../apps/admin/dist/', import.meta.url)),
          browserDirectory: fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)),
        },
      })
      try {
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1, 'core-fields', true)", [tenantId])
        await pool.query("UPDATE core.roles SET permissions = '{}' WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const grantId = newId('wsg')
        await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
          SELECT $3, tenant_id, workspace_id, 'role', $4, ARRAY['forms:read','forms:edit'] FROM core.forms WHERE tenant_id = $1 AND id = $2`,
        [tenantId, formId, grantId, roleId])
        const browser = await chromium.launch()
        try {
          const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
          const errors: string[] = []
          page.on('pageerror', error => errors.push(error.message))
          await page.context().addCookies(cookie.split('; ').map(pair => {
            const separator = pair.indexOf('=')
            return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: origin }
          }))
          await page.goto(`${origin}/admin/forms/${formId}`)
          await page.getByRole('link', { name: 'Open editor' }).press('Enter')
          const canvas = page.getByRole('region', { name: 'Form canvas' })
          const draft = page.getByRole('status').filter({ hasText: 'Draft saved' })
          await browserExpect(page.getByRole('heading', { name: 'Realtime form' }), errors.join('\n')).toBeVisible()
          await page.getByRole('button', { name: 'Add Short text', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Short text', { exact: true })).toBeVisible()
          await page.getByLabel('Field label').fill('Contact name')
          await page.getByRole('button', { name: 'Apply label' }).press('Enter')
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Add Long text', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Undo', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toHaveCount(0)
          await browserExpect(draft).toBeVisible()
          await page.getByRole('button', { name: 'Redo', exact: true }).press('Enter')
          await browserExpect(canvas.getByText('Long text', { exact: true })).toBeVisible()
          await browserExpect(draft).toBeVisible()
          await page.reload()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()

          await page.setViewportSize({ width: 390, height: 844 })
          await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toBeVisible()
          expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390)
          await pool.query("UPDATE core.workspace_grants SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, grantId])
          await page.reload()
          await browserExpect(page.getByText('Read-only draft', { exact: true })).toBeVisible()
          await browserExpect(canvas.getByText('Contact name', { exact: true })).toBeVisible()
          await browserExpect(page.getByRole('button', { name: 'Add Short text', exact: true })).toHaveCount(0)
          expect(errors).toEqual([])
        } finally { await browser.close() }
      } finally { await server.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 35_000)
