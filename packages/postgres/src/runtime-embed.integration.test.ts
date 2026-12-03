import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect as browserExpect } from '@playwright/test'
import { emptySchema, newId, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import { createAccessToken, createHttpApp, createRuntimeLinkRoutes, loadEmbedScript, loadRuntimeSpa } from '@wrongform/server'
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

test('loads the external component and checks frame identity for every embed mode', async () => {
  const script = await loadEmbedScript(new URL('../../../apps/server/dist/embed-browser.js', import.meta.url))
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    routes: [script],
  })
  const assetUrl = origin + '/embed.js'
  const first = await app.fetch(new Request(assetUrl))
  expect(first.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
  const etag = first.headers.get('etag') ?? expect.unreachable('Missing embed ETag')
  expect((await app.fetch(new Request(assetUrl, { headers: { 'If-None-Match': etag } }))).status).toBe(304)
  expect(await (await app.fetch(new Request(assetUrl, { method: 'HEAD' }))).text()).toBe('')
  const receipt = { type: 'wf:submitted', submissionId: 'sub_01ARZ3NDEKTSV4RRFFQ69G5FAV', number: 42 }
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.route(assetUrl, async route => {
      const response = await app.fetch(new Request(route.request().url()))
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    })
    await page.route(origin + formPath + '**', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><title>Fixture form</title><h1>Equipment request</h1>',
    }))
    await page.route(permitted + '/**', route => route.fulfill({ contentType: 'text/html', body: `
      <!doctype html><title>Host site</title><meta name="viewport" content="width=device-width, initial-scale=1">
      <script src="${assetUrl}" async></script>
      <script>document.addEventListener('wf:submitted', event => {
        document.body.dataset.receipt = JSON.stringify(event.detail)
        document.body.dataset.receiptCount = String(Number(document.body.dataset.receiptCount ?? 0) + 1)
      })</script>
      ${['inline', 'popup', 'slider'].map(mode => `<wrongform-form mode="${mode}" title="Equipment request"
        label="Open ${mode}" src="${origin}${formPath}" lang="en" prefill-department="Design"></wrongform-form>`).join('')}
    ` }))
    await page.goto(permitted)
    const inline = page.locator('wrongform-form[mode="inline"]')
    const inlineFrame = inline.frameLocator('iframe')
    await browserExpect(inlineFrame.getByRole('heading', { name: 'Equipment request' })).toBeVisible()
    const src = await inline.locator('iframe').getAttribute('src')
    const url = new URL(src ?? expect.unreachable('Missing frame source'))
    expect(url.searchParams.get('wf-parent')).toBe(permitted)
    expect(url.searchParams.get('department')).toBe('Design')
    expect(url.searchParams.get('lang')).toBe('en')
    await page.locator('body').evaluate((node, { receipt, origin }) => {
      const view = node.ownerDocument.defaultView
      if (view) view.dispatchEvent(new MessageEvent('message', { source: view, origin, data: receipt }))
    }, { receipt, origin })
    await browserExpect(page.locator('body')).not.toHaveAttribute('data-receipt')

    await inlineFrame.getByRole('heading').evaluate((node, target) => node.ownerDocument.defaultView?.parent.postMessage({ type: 'wf:resize', height: 440 }, target), permitted)
    await browserExpect(inline.locator('iframe')).toHaveCSS('height', '440px')
    await inlineFrame.getByRole('heading').evaluate((node, { target, payload }) => {
      const host = node.ownerDocument.defaultView?.parent
      host?.postMessage({ ...payload, values: { fixture: 'private' } }, target)
      host?.postMessage(payload, target)
      host?.postMessage(payload, target)
    }, { target: permitted, payload: receipt })
    const { submissionId, number } = receipt
    await browserExpect(page.locator('body')).toHaveAttribute('data-receipt', JSON.stringify({ submissionId, number }))
    await browserExpect(page.locator('body')).toHaveAttribute('data-receipt-count', '1')

    for (const mode of ['popup', 'slider']) {
      const widget = page.locator(`wrongform-form[mode="${mode}"]`)
      const open = widget.getByRole('button', { name: 'Open ' + mode })
      await open.focus()
      await page.keyboard.press('Enter')
      const dialog = widget.getByRole('dialog', { name: 'Equipment request' })
      await browserExpect(dialog).toBeVisible()
      const frameHeading = dialog.frameLocator('iframe').getByRole('heading', { name: 'Equipment request' })
      await browserExpect(frameHeading).toBeVisible()
      if (mode === 'popup') await dialog.getByRole('button', { name: 'Close' }).click()
      else await frameHeading.evaluate((node, target) => node.ownerDocument.defaultView?.parent.postMessage({ type: 'wf:close' }, target), permitted)
      await browserExpect(dialog).toHaveCount(0)
      await browserExpect(open).toBeFocused()
    }
    const popup = page.locator('wrongform-form[mode="popup"]')
    const slider = page.locator('wrongform-form[mode="slider"]').getByRole('button', { name: 'Open slider' })
    await popup.getByRole('button', { name: 'Open popup' }).press('Enter')
    await popup.evaluate(async widget => {
      const dialog = widget.shadowRoot?.querySelector('dialog')
      const sliderOpen = widget.ownerDocument.querySelector('wrongform-form[mode="slider"]')?.shadowRoot?.querySelector('button')
      if (!dialog?.open || !sliderOpen) throw new Error('Missing embed controls')
      const closed = new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), { once: true }))
      dialog.close()
      sliderOpen.focus()
      await closed
    })
    await browserExpect(slider).toBeFocused()
    expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
  } finally { await browser.close() }
}, 25_000)
