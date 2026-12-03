import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect as browserExpect } from '@playwright/test'
import { emptySchema, newId, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import { createAccessToken, createHttpApp, createRuntimeLinkRoutes, loadRuntimeSpa } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'http://127.0.0.1:18151'
const permitted = 'http://127.0.0.1:18152'
const denied = 'http://127.0.0.1:18153'
const formPath = '/f/realtime-test/realtime-form'

function embeddedUrl(parent: string) {
  return `${origin}${formPath}?${new URLSearchParams({ 'wf-embed': '1', 'wf-parent': parent })}`
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('frames only the published public document under its owner’s allowlist', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 28))
    const versionId = newId('fv')
    const base = emptySchema('en')
    const schema = (allowedOrigins: string[]) => ({ ...base, settings: { ...base.settings, embed: { allowedOrigins } } })
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, schema([permitted])])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const secret = createAccessToken()
    await pool.query(`
      INSERT INTO core.access_links (id, tenant_id, form_id, kind, token_hash, max_submissions, created_by)
      VALUES ($1,$2,$3,'single_use',$4,1,'test')
    `, [newId('lnk'), tenantId, formId, secret.tokenHash])
    const dir = await mkdtemp(join(tmpdir(), 'wrongform-embed-'))
    try {
      await writeFile(join(dir, 'index.html'), '<!doctype html><html lang="en"><head><title>WrongForm</title><!-- wrongform:import-map --></head><body><div id="wf-root"></div></body></html>')
      const requests = new RequestContextStore()
      const runtime = await loadRuntimeSpa(dir, { importMap: async () => ({ imports: {}, integrity: {} }) })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests }, routes: [runtime.route, ...createRuntimeLinkRoutes({ database, requests, runtime })],
      })
      const fetchPage = (url: string) => app.fetch(new Request(url), '127.0.0.1')
      const csp = (response: Response) => response.headers.get('content-security-policy')
      const direct = await fetchPage(origin + formPath)
      expect(direct.status).toBe(200)
      expect(csp(direct)).toContain("frame-ancestors 'none'")
      const embedded = await fetchPage(embeddedUrl(permitted))
      expect(embedded.status).toBe(200)
      expect(csp(embedded)).toContain('frame-ancestors ' + permitted)
      expect(csp(embedded)).toMatch(/script-src 'self' 'nonce-[^']+'/u)
      expect(await embedded.text()).toContain(`name="wrongform-embed-parent" content="${permitted}"`)
      expect(csp(await fetchPage(embeddedUrl(denied)))).toContain("frame-ancestors 'none'")
      expect(csp(await fetchPage(embeddedUrl(permitted + '/page')))).toContain("frame-ancestors 'none'")
      expect(csp(await fetchPage(origin + '/admin/?wf-embed=1'))).toContain("frame-ancestors 'none'")
      const tokenUrl = embeddedUrl(permitted).replace(formPath, '/l/' + secret.token)
      const restricted = await fetchPage(tokenUrl)
      expect(restricted.status).toBe(200)
      expect(csp(restricted)).toContain("frame-ancestors 'none'")

      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.route(origin + '/**', async route => {
          const response = await fetchPage(route.request().url())
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
        })
        await page.route(url => url.origin === permitted || url.origin === denied, route => route.fulfill({
          contentType: 'text/html', body: `<!doctype html><title>Host</title><iframe title="Request" src="${embeddedUrl(permitted)}"></iframe>`,
        }))
        await page.goto(permitted)
        const frame = page.frameLocator('iframe')
        await browserExpect(frame.getByRole('heading', { name: 'Realtime form' })).toBeVisible()
        await page.goto(denied)
        await browserExpect(frame.getByRole('heading', { name: 'Realtime form' })).toHaveCount(0)
      } finally { await browser.close() }
      await pool.query('UPDATE core.form_versions SET schema = $2 WHERE id = $1', [versionId, schema(['*'])])
      expect(csp(await fetchPage(embeddedUrl(permitted)))).toContain("frame-ancestors 'none'")
      await pool.query('UPDATE core.form_versions SET schema = $2 WHERE id = $1', [versionId, schema([])])
      expect(csp(await fetchPage(embeddedUrl(permitted)))).toContain('frame-ancestors http: https:')
      await pool.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND form_id = $2 AND kind = 'public'", [tenantId, formId])
      const closed = await fetchPage(embeddedUrl(permitted))
      expect(closed.status).toBe(410)
      expect(csp(closed)).toContain("frame-ancestors 'none'")
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
}, 25_000)
