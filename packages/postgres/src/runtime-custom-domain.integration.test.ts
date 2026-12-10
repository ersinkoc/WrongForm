import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import {
  createCustomDomainRouter, createFileAccessRoutes, createHttpApp, createLocalStorage, createPluginAssets,
  createRespondentEditRoutes, createRespondentMediaRoute, createRespondentReadRoute, createRespondentStartRoute, createRespondentSubmitRoute,
  createRuntimeLinkRoutes, loadBrowserAssets, loadRuntimeSpa,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const main = 'https://forms.example.test'
const custom = 'https://feedback.example.test'
const otherHost = 'https://foreign.example.test'
const sessions = '/api/public/v1/sessions'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens a verified host only within the organization that registered it', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 29)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const schema = emptySchema('en')
    const formSchema = { ...schema, settings: { ...schema.settings, antiAbuse: { ...schema.settings.antiAbuse, honeypot: false } },
      submit: { ...schema.submit, editWindowHours: 6, confirmation: {
        kind: 'message', title: { en: 'Response received' }, body: { en: '' }, showEditLink: true, showPdfDownload: false,
      } },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, formSchema])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [main])
    const domain = newId('dom')
    await pool.query(`
      INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
      VALUES ($1,$2,'feedback.example.test',$3,now())
    `, [domain, tenantId, '0'.repeat(64)])
    const otherTenant = newId('tnt')
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [otherTenant])
    const otherWorkspace = newId('ws')
    const otherForm = newId('frm')
    const otherVersion = newId('fv')
    const otherAuthor = newId('usr')
    await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other-author@example.test','Other author')", [otherAuthor])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Other workspace')", [otherWorkspace, otherTenant])
    await pool.query(`
      INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      VALUES ($1,$2,$3,'Other form','realtime-form','draft',$4,$5)
    `, [otherForm, otherTenant, otherWorkspace, schema, otherAuthor])
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'other-fixture','{}',0,$5)
    `, [otherVersion, otherTenant, otherForm, schema, otherAuthor])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
      [otherTenant, otherForm, otherVersion])
    await pool.query(`
      INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
      VALUES ($1,$2,'foreign.example.test',$3,now())
    `, [newId('dom'), otherTenant, '0'.repeat(64)])
    const dir = await mkdtemp(join(tmpdir(), 'wrongform-custom-domain-'))
    const kernel = await createWrongformKernel({ directory: dir, database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const storage = { name: 'local', driver: createLocalStorage(join(dir, 'files')) }
      const themeId = newId('thm')
      const fileId = newId('fil')
      const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
      const storageKey = `t/${tenantId}/2026/12/${fileId}`
      await storage.driver.put(storageKey, new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(bytes)
        controller.close()
      } }), { size: bytes.length, mime: 'image/png' })
      await pool.query("INSERT INTO core.themes (id, tenant_id, name, tokens) VALUES ($1,$2,'Theme','{}')", [themeId, tenantId])
      await pool.query(`
        INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
        VALUES ($1,$2,'local',$3,'theme.png','image/png',$4,$5,'clean','theme',$6)
      `, [fileId, tenantId, storageKey, bytes.length, createHash('sha256').update(bytes).digest('hex'), themeId])
      await pool.query('UPDATE core.themes SET logo_file_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, themeId, fileId])
      await pool.query('UPDATE core.forms SET theme_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, themeId])

      const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
      const runtime = await loadRuntimeSpa(fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)), assets)
      const customDomains = createCustomDomainRouter(database, new URL(main))
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, customDomains },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [runtime.route, shared.route, assets.route, ...createRuntimeLinkRoutes({ database, requests: kernel.requests, runtime }),
          createRespondentStartRoute({ database, kernel }), createRespondentReadRoute({ database, kernel }),
          createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl: new URL(main) }),
          ...createRespondentEditRoutes(database, kernel, runtime),
          ...createFileAccessRoutes({ database, kernel, masterKey, storage, publicUrl: main }),
          createRespondentMediaRoute({ database, kernel, masterKey, storage, publicUrl: main }),
        ],
      })
      const fetchPage = (url: string, headers?: Record<string, string>) => app.fetch(new Request(url, { ...(headers && { headers }) }), '127.0.0.1')
      const locator = 'A'.repeat(43)
      const authorization = locator + '.' + 'B'.repeat(43)
      const emailTracking = locator + '.1760000000000.' + 'C'.repeat(43)
      for (const [method, path] of [['GET', '/a/review'], ['HEAD', '/a/review'], ['GET', '/a/' + locator], ['GET', '/a/' + authorization],
        ['GET', '/api/public/v1/workflow-action'], ['POST', '/api/public/v1/workflow-action'],
        ['POST', '/api/public/v1/workflow-action/refresh'],
        ['GET', '/api/public/v1/actions/' + authorization], ['POST', '/api/public/v1/actions/' + authorization],
        ['POST', '/api/public/v1/actions/' + locator + '/refresh'], ['GET', '/s/' + authorization], ['GET', '/s/' + emailTracking],
        ['GET', '/s/status'], ['HEAD', '/s/status'], ['GET', '/api/public/v1/response-status'], ['POST', '/api/public/v1/response-status/refresh'],
        ['GET', '/e/review'], ['POST', '/e/editor'], ['GET', '/api/public/v1/response-edit'], ['PUT', '/api/public/v1/response-edit'],
        ['GET', '/api/public/v1/tracking/' + emailTracking], ['POST', '/api/public/v1/tracking/' + locator + '/refresh']] as const) {
        expect(await customDomains(new Request(custom + path, { method }))).toMatchObject({ customDomain: { tenantId, origin: custom } })
      }
      const wrongMethod = await customDomains(new Request(custom + '/api/public/v1/actions/' + locator + '/refresh'))
      expect(wrongMethod).toMatchObject({ status: 404 })
      expect(await customDomains(new Request(custom + '/a'))).toMatchObject({ request: { url: custom + '/f/realtime-test/a' } })
      expect(await customDomains(new Request(custom + '/api/public/v1/workflow-action/refresh'))).toMatchObject({ status: 404 })
      const trackingRecoveryGet = await customDomains(new Request(custom + '/api/public/v1/tracking/' + locator + '/refresh'))
      expect(trackingRecoveryGet).toMatchObject({ status: 404 })
      expect(await customDomains(new Request(custom + '/api/public/v1/response-status/refresh'))).toMatchObject({ status: 404 })
      expect(await customDomains(new Request(custom + '/s'))).toMatchObject({ request: { url: custom + '/f/realtime-test/s' } })
      const alias = await fetchPage(custom + '/realtime-form')
      expect(alias.status).toBe(200)
      expect(await alias.text()).toContain('name="wrongform-public-path" content="/f/realtime-test/realtime-form"')
      const direct = await fetchPage(custom + '/f/realtime-test/realtime-form')
      expect(direct.status).toBe(200)
      expect(await direct.text()).toContain(`name="wrongform-version" content="${versionId}"`)
      for (const path of ['/realtime-form', '/f/other/realtime-form']) {
        const other = await fetchPage(otherHost + path)
        expect(other.status).toBe(200)
        const html = await other.text()
        expect(html).toContain(`name="wrongform-version" content="${otherVersion}"`)
        expect(html).not.toContain(versionId)
      }
      expect((await fetchPage(custom + '/f/other/realtime-form')).status).toBe(404)
      expect((await fetchPage(otherHost + '/f/realtime-test/realtime-form')).status).toBe(404)
      expect((await fetchPage(custom + '/api/v1/openapi.json')).status).toBe(404)
      const management = await fetchPage(custom + '/admin/forms/a?private=query')
      expect(management.status).toBe(303)
      expect(management.headers.get('location')).toBe(main + '/admin/')
      expect((await fetchPage('https://unknown.example.test/realtime-form', { 'X-Forwarded-Host': new URL(custom).hostname })).status).toBe(404)
      expect((await fetchPage(main + '/f/realtime-test/realtime-form')).status).toBe(200)
      expect((await fetchPage('http://127.0.0.1:3000/healthz')).status).toBe(200)

      const begin = (target: string) => app.fetch(new Request(target + sessions, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ link: { tenantSlug: 'realtime-test', slug: 'realtime-form' } }),
      }), '127.0.0.1')
      expect((await begin(otherHost)).status).toBe(404)
      const started = await begin(custom)
      expect(started.status).toBe(201)
      const session = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })
        .parse(await started.json())
      const header = { Authorization: 'Bearer ' + session.sessionToken }
      const sessionPath = sessions + '/' + session.bootstrap.session.id
      expect((await fetchPage(otherHost + sessionPath, header)).status).toBe(401)
      const grant = await fetchPage(custom + sessionPath + '/media/' + fileId + '/url', header)
      expect(grant.status).toBe(200)
      const { url } = v.object({ url: v.string() }).parse(await grant.json())
      expect(new URL(url).origin).toBe(custom)
      expect(Buffer.from(await (await fetchPage(url)).arrayBuffer())).toEqual(bytes)
      expect((await fetchPage(url.replace(custom, otherHost))).status).toBe(404)
      const mediaPath = sessionPath + '/media/' + fileId + '/url'
      const stream = { 'X-WF-Media-Transport': 'stream' }
      expect((await fetchPage(custom + mediaPath, stream)).status).toBe(401)
      expect((await fetchPage(otherHost + mediaPath, { ...header, ...stream })).status).toBe(401)
      const image = await fetchPage(custom + mediaPath, { ...header, ...stream, Range: 'bytes=0-7' })
      expect(image.status).toBe(206)
      expect(image.headers.get('content-type')).toBe('image/png')
      expect(image.headers.get('cache-control')).toBe('private, no-store')
      expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes.subarray(0, 8))

      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        const fileRequests: string[] = []
        page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/files/')) fileRequests.push(request.url()) })
        page.setDefaultTimeout(6_000)
        await page.route(custom + '/**', async route => {
          const incoming = route.request()
          const body = incoming.postDataBuffer()
          const headers = await incoming.allHeaders()
          delete headers['accept-encoding']
          // Intercepted requests lack the Fetch Metadata added at network dispatch.
          if (incoming.url() === custom + '/e/editor' && incoming.isNavigationRequest()) {
            headers['sec-fetch-site'] ??= 'same-origin'
          }
          const response = await app.fetch(new Request(incoming.url(), { method: incoming.method(), headers,
            ...(body && { body: Uint8Array.from(body) }) }), '127.0.0.1')
          await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        })
        await page.goto(custom + '/realtime-form')
        await browserExpect(page.locator('[data-wf-theme-image="logo"] canvas')).toHaveAttribute('data-preview-width', '3')
        expect(fileRequests).toEqual([])
        const accepted = page.waitForResponse(response => response.url().endsWith('/submit'))
        await page.getByRole('button', { name: 'Send response' }).click()
        const response = await accepted
        expect(response.status()).toBe(200)
        const { editToken } = v.object({ editToken: v.string() }).parse(await response.json())
        const editPath = '/e/' + editToken
        const editApi = '/api/public/v1/edit/' + editToken
        const document = page.waitForResponse(item => item.url() === custom + '/e/editor')
        await page.getByRole('button', { name: 'Edit your response' }).click()
        const opened = await document
        expect(opened.status()).toBe(200)
        expect(opened.request().method()).toBe('POST')
        const editBody = opened.request().postData() ?? ''
        expect(new URLSearchParams(editBody).get('proof')).toBe(editToken)
        await browserExpect(page.getByRole('heading', { name: 'Edit your response' })).toBeVisible()
        expect(page.url()).toBe(custom + '/e/editor')
        expect((await app.fetch(new Request(otherHost + '/e/editor', { method: 'POST',
          headers: { Origin: otherHost, 'Content-Type': 'application/x-www-form-urlencoded' }, body: editBody,
        }), '127.0.0.1')).status).toBe(404)
        expect((await fetchPage(custom + editPath)).status).toBe(200)
        expect((await fetchPage(otherHost + editPath)).status).toBe(404)
        expect((await fetchPage(otherHost + editApi)).status).toBe(401)
        const browserEdit = await fetchPage(custom + editApi)
        expect(browserEdit.status).toBe(200)
        const revision = browserEdit.headers.get('etag') ?? expect.unreachable('Missing edit revision')
        const options = (host: string) => app.fetch(new Request(host + editApi + '/options', { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'If-Match': revision }, body: JSON.stringify({ path: ['unknown'], q: '', values: {} }),
        }), '127.0.0.1')
        expect((await options(custom)).status).toBe(404)
        expect((await options(otherHost)).status).toBe(401)
        const validate = (host: string) => app.fetch(new Request(host + editApi + '/remote-validate', { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'If-Match': revision },
          body: JSON.stringify({ path: ['unknown'], validatorId: 'fixture/remote', values: {} }),
        }), '127.0.0.1')
        expect((await validate(custom)).status).toBe(404)
        expect((await validate(otherHost)).status).toBe(401)
        const save = await app.fetch(new Request(custom + editApi, { method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'If-Match': revision }, body: JSON.stringify({ values: {} }),
        }), '127.0.0.1')
        expect(save.status).toBe(200)
        expect(await pool.query('SELECT count(*)::int AS count FROM core.submissions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId]))
          .toEqual([{ count: 1 }])
      } finally { await browser.close() }

      await pool.query("UPDATE core.tenant_domains SET archived_at = now() WHERE id = $1", [domain])
      expect((await fetchPage(custom + '/realtime-form')).status).toBe(404)
    } finally { await kernel.stop(); await rm(dir, { recursive: true, force: true }) }
  })
}, 25_000)
