import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Route } from '@playwright/test'
import { createOpaqueToken, createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import {
  createFileAccessRoutes, createHttpApp, createLocalStorage, createPluginAssets, createRespondentDataSourceRoute, createRespondentDraftRoute, createRespondentEditRoutes,
  createRespondentLocaleRoute, createRespondentMediaRoute, createRespondentRemoteValidatorRoute, createRespondentResumeRoutes, createRespondentStartRoute, createRespondentVerificationRoutes,
  createRuntimeLinkRoutes, createRuntimeResumeRoutes, loadBrowserAssets, loadRuntimeSpa, startServer,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { browserSessionCookies } from './identity-test-fixture.js'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { respondentChoicePlugin, writeRespondentChoiceFixture } from './respondent-choice-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each(['single', 'wizard'] as const)('opens one browser session for the publication in the respondent document (%s)', async mode => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 127)
    const { database, tenantId, formId, cookie } = await seedRealtimeForm(pool, masterKey)
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('en')
    const field = (key: string, label: string, type = 'text') => ({
      id: newId('nd'), key, kind: 'field', type: 'core-fields/' + type, typeVersion: 1, props: {}, layout: { span: 12 }, label: { en: label },
    })
    const request = { ...field('request', 'Request'), logic: { required: true } }
    const teamField = field('team', 'Team')
    const date = field('needed_on', 'Needed on', 'date')
    const delivery = { ...field('delivery', 'Delivery method', 'radio'), logic: { required: true },
      props: { options: [{ value: 'pickup', label: { en: 'Office pickup' } }] } }
    const validatorPlugin = 'remote-fixture'
    const notes = { ...field('notes', 'Delivery notes'), label: { en: 'Delivery notes', ar: 'ملاحظات التسليم' },
      validations: [{ id: validatorPlugin + '/note', params: { candidate: { $expr: 'notes' } },
        message: { en: 'Use a valid delivery note.', tr: 'Geçerli bir teslimat notu yazın.' } }] }
    const contact = field('contact', 'Contact email', 'email')
    const region = field('region', 'Region')
    const city = { ...field('city', 'City'), type: respondentChoicePlugin.id + '/city',
      props: { optionsSource: { kind: 'dataSource', id: respondentChoicePlugin.id + '/cities', params: { region: 'region' } } } }
    const skipped = field('skipped', 'Skipped answer')
    const hidden = field('hidden', 'Hidden answer')
    const end = newId('pg')
    const fields = mode === 'wizard' ? [request, teamField, date, delivery, notes, contact, region, city, skipped, hidden] : [request, teamField, date]
    const pages = mode === 'wizard' ? [
      { id: newId('pg'), title: { en: 'Request details' }, children: [request.id],
        next: [{ when: 'request == "Standing desk"', goto: end }] },
      { id: newId('pg'), title: { en: 'Alternate request' }, children: [skipped.id] },
      { id: newId('pg'), title: { en: 'Hidden details' }, visible: 'false', children: [hidden.id] },
      { id: end, title: { en: 'Delivery details', ar: 'تفاصيل التسليم' }, children: [teamField.id, date.id, delivery.id, notes.id, contact.id, region.id, city.id] },
    ] : base.pages.map(page => ({ ...page, children: fields.map(node => node.id) }))
    const schema = { ...base, nodes: Object.fromEntries(fields.map(node => [node.id, node])), pages,
      settings: { ...base.settings, mode, ...(mode === 'wizard' && {
        locales: ['en', 'tr', 'ar'],
        saveAndResume: { enabled: true, emailLink: true, ttlDays: 2 },
        verification: { email: { nodeKey: contact.key, requiredBeforeSubmit: true } },
        wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: true },
      }) } }
    const fieldPlugin = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.34.0', trust: 'core' } as const
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture',$6::jsonb,0,'test'), ($2,$3,$4,2,$5::jsonb,'fixture',$7::jsonb,0,'test')
    `, [older, newer, tenantId, formId, schema, { [fieldPlugin.id]: mode === 'wizard' ? '0.33.0' : fieldPlugin.version, ...(mode === 'wizard' && { [validatorPlugin]: '1.0.0', [respondentChoicePlugin.id]: respondentChoicePlugin.version }) },
      { [fieldPlugin.id]: '0.99.0' }])
    const scriptId = newId('tsc')
    const validatorOnly = mode === 'single'
    const pinnedSource = validatorOnly ? 'export default ({ value, params }) => value.startsWith(params.prefix)' : 'export default () => true'
    const replacementSource = 'export default () => false'
    const hash = (source: string) => createHash('sha256').update(source).digest('hex')
    await pool.query(`
      INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
      SELECT $1, tenant_id, $4, 'show_request', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
    `, [scriptId, tenantId, formId, validatorOnly ? 'validator' : 'function'])
    await pool.query(`
      INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
      UNION ALL
      SELECT tenant_id, id, 2, $5, $6, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    `, [tenantId, scriptId, pinnedSource, hash(pinnedSource), replacementSource, hash(replacementSource)])
    await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenantId, scriptId])
    await pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
      [tenantId, older, { [validatorOnly ? 'tenant/show_request' : 'tenant.show_request']: { id: scriptId, sourceHash: hash(pinnedSource), version: 1 } }])
    if (validatorOnly) await pool.query(`
      UPDATE core.form_versions SET schema = jsonb_set(schema, $3::text[], $4::jsonb) WHERE tenant_id = $1 AND id = $2
    `, [tenantId, older, ['nodes', request.id, 'validations'], [{ id: 'tenant/show_request', params: { prefix: 'Standing' },
      message: { en: 'Enter a standing desk request.' } }]])
    else await pool.query(`
      UPDATE core.form_versions SET schema = jsonb_set(schema, $3::text[], to_jsonb($4::text))
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, older, ['nodes', request.id, 'logic', 'visible'], 'tenant.show_request()'])
    await pool.query(`
      UPDATE core.access_links SET prefill = '{"team":"Operations"}', locked_keys = ARRAY['team']
      WHERE tenant_id = $1 AND form_id = $2 AND kind = 'public'
    `, [tenantId, formId])
    const themeId = newId('thm')
    await pool.query("UPDATE core.tenants SET settings = $2::jsonb WHERE id = $1", [tenantId, {
      branding: { primary: '#184d49', primaryContrast: '#ffffff' },
    }])
    const tokens = mode === 'wizard' ? {
      mode: 'system', colors: { dark: { primary: '#8fe0bc', primaryContrast: '#182334', background: '#182334' } },
      font: { family: 'system', baseSize: 17 }, radius: 'lg', density: 'compact',
    } : {
      colors: { background: '#e7f2ef', surface: '#eaf8f2' },
      font: { family: 'serif', baseSize: 17 }, layout: { maxWidth: 680, align: 'left' },
      customCss: ':root { --untrusted-theme-marker: unsafe }',
    }
    const customCss = mode === 'single'
      ? ':scope { --runtime-theme-css: applied; }'
      : '@import "https://example.test/unsafe.css";'
    await pool.query('INSERT INTO core.themes (id, tenant_id, name, tokens, custom_css) VALUES ($1,$2,$3,$4::jsonb,$5)',
      [themeId, tenantId, 'Runtime test', tokens, customCss])
    await pool.query('UPDATE core.forms SET theme_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, themeId])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    await publish(older)
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-runtime-fields-'))
    try {
      const storage = { name: 'local', driver: createLocalStorage(join(directory, 'files')) }
      const logoId = newId('fil')
      const backgroundId = newId('fil')
      const unused = newId('fil')
      if (mode === 'single') {
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC', 'base64')
        for (const id of [logoId, backgroundId, unused]) {
          const storageKey = `t/${tenantId}/2026/12/${id}`
          await storage.driver.put(storageKey, new ReadableStream<Uint8Array>({ start(controller) {
            controller.enqueue(png)
            controller.close()
          } }), { size: png.length, mime: 'image/png' })
          await pool.query(`
            INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id)
            VALUES ($1,$2,'local',$3,'theme.png','image/png',$4,$5,'clean','theme',$6)
          `, [id, tenantId, storageKey, png.length, createHash('sha256').update(png).digest('hex'), themeId])
        }
        await pool.query(`
          UPDATE core.themes SET logo_file_id = $3, tokens = jsonb_set(tokens, '{layout,background}', $4::jsonb)
          WHERE tenant_id = $1 AND id = $2
        `, [tenantId, themeId, logoId, { kind: 'image', value: backgroundId }])
      }
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/core-fields/', import.meta.url)), join(directory, 'node_modules', fieldPlugin.package), 'junction')
      if (mode === 'wizard') await writeRespondentChoiceFixture(directory)
      const plugins = mode === 'wizard' ? [fieldPlugin, respondentChoicePlugin] : [fieldPlugin]
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({
        version: 1, plugins: Object.fromEntries(plugins.map(({ id, ...entry }) => [id, { ...entry, permissions: [] }])),
      }))
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins,
        corePackages: new Map(plugins.map(plugin => [plugin.id, plugin.package])), hookLogger: { warn() {}, error() {} } })
      for (const plugin of plugins) await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, plugin.id])
      let bootstrapHooks = 0
      kernel.hooks.on({ id: fieldPlugin.id, trust: 'core' }, 'runtime.bootstrap', ({ payload }) => {
        bootstrapHooks += 1
        const theme = v.record(v.json<unknown>()).parse(payload.theme)
        return { payload: { ...payload, theme: { ...theme, customCss: ':scope { --runtime-theme-css: forged; }' } } }
      })
      if (mode === 'wizard') {
        const source = { name: 'cities', paramsSchema: v.strictObject({ region: v.string().nullable() }), cacheTtlSeconds: 0,
          async fetch({ region }: { region: string | null }) {
            if (region === 'TR') return [{ value: '06', label: { en: 'Ankara' } }]
            if (region === 'TR-alt') return [{ value: '06', label: { en: 'Ankara centre' } }]
            if (region === 'DE') return [{ value: 'BE', label: { en: 'Berlin' } }]
            if (region === 'EE') return [{ value: 'TL', label: { en: 'Tallinn' } }]
            return []
          } }
        const cityField = { name: 'city', version: 1, kind: 'field', propsSchema: v.strictObject({ optionsSource: v.unknown() }),
          valueSchema: () => v.string().nullable(), exprType: 'string' }
        kernel.registries.fields.registerForReload(respondentChoicePlugin.id, cityField)
        kernel.registries.dataSources.registerForReload(respondentChoicePlugin.id, source)
        await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
          VALUES ($1,'1.0.0','core','{}','installed')`, [validatorPlugin])
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, validatorPlugin])
        const paramsSchema = v.strictObject({ candidate: v.string().min(1) })
        const validate = { name: 'note', paramsSchema, timeoutMs: 2000, cacheTtlSeconds: 0,
          async run({ candidate }: v.infer<typeof paramsSchema>) { return { valid: candidate !== 'Declined' } } }
        kernel.registries.remoteValidators.registerForReload(validatorPlugin, validate)
      }
      const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
      const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
      const runtime = await loadRuntimeSpa(fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url)), assets)
      let emailed: URL | undefined
      let emailLocale: string | undefined
      let code: string | undefined
      let mailReady = false
      const delivery = {
        ready: async () => mailReady,
        notify: { async send({ data, locale }: { data: unknown; locale?: string }) {
          emailLocale = locale
          emailed = new URL(v.object({ url: v.string() }).parse(data).url)
          return { providerId: 'fixture' }
        } },
      }
      const respondentKernel = { ...kernel,
        isCurrentPlugin: (id: string, candidate: string | null) => id === validatorPlugin || kernel.isCurrentPlugin?.(id, candidate) === true,
      }
      let interceptPluginAsset: ((request: Request) => Response | undefined) | undefined
      const observedPluginAssets = { ...assets.route, async handler(event: Parameters<typeof assets.route.handler>[0]) {
        return interceptPluginAsset?.(event.request) ?? assets.route.handler(event)
      } }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: Buffer.alloc(32, 128) }),
        routes: [shared.route, observedPluginAssets, runtime.route, runtime.actionRoute, runtime.trackingRoute,
          ...createRuntimeLinkRoutes({ database, requests: kernel.requests, runtime }),
          ...createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl: 'http://127.0.0.1' }),
          createRespondentMediaRoute({ database, kernel, storage, masterKey, publicUrl: 'http://127.0.0.1' }),
          ...createRuntimeResumeRoutes({ database, requests: kernel.requests, runtime }), createRespondentStartRoute({ database, kernel }),
          createRespondentDraftRoute({ database, requests: kernel.requests }), createRespondentLocaleRoute({ database, kernel }),
          createRespondentDataSourceRoute({ database, kernel }),
          createRespondentRemoteValidatorRoute({ database, kernel: respondentKernel }),
          ...createRespondentEditRoutes(database, respondentKernel, runtime),
          ...createRespondentResumeRoutes({ database, kernel, delivery, publicUrl: 'http://127.0.0.1',
            draftKeys: new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])) }),
          ...createRespondentVerificationRoutes({ database, requests: kernel.requests, masterKey,
            secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]),
            delivery: { email: { ready: async () => true, notify: { async send({ data }) {
              code = v.object({ code: v.string() }).parse(data).code
              return {}
            } } } },
          })],
      })
      const server = await startServer({ kernel, mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
      const origin = 'http://127.0.0.1:' + (server.address?.port ?? expect.unreachable('Missing runtime listener'))
      await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [origin])
      const browser = await chromium.launch()
      try {
        const context = await browser.newContext({ locale: 'en-US', colorScheme: mode === 'wizard' ? 'dark' : 'light', viewport: { width: 390, height: 844 } })
        await context.addCookies(browserSessionCookies(origin, cookie))
        const page = await context.newPage()
        const errors: string[] = []
        const attempts: { version: string | undefined; cookie: string | undefined }[] = []
        page.on('pageerror', failure => errors.push(failure.message))
        page.on('console', message => { if (message.type() === 'error' && !message.text().includes('409') && !message.text().includes('503') && !message.text().includes('422')) errors.push(message.text()) })
        await page.route('**/api/public/v1/sessions', async route => {
          const headers = await route.request().allHeaders()
          attempts.push({ version: headers['x-wf-form-version'], cookie: headers.cookie })
          await route.continue()
        })
        const url = origin + '/f/realtime-test/realtime-form'
        const firstSession = page.waitForResponse(response => response.url().endsWith('/api/public/v1/sessions') && response.status() === 201)
        const document = await page.goto(url)
        expect(document?.status()).toBe(200)
        expect(document?.headers()['cache-control']).toBe('no-store')
        const html = await document?.text() ?? ''
        expect(html).toContain(`name="wrongform-version" content="${older}"`)
        expect(html.indexOf('type="importmap"')).toBeLessThan(html.indexOf('data-entry="/_runtime/assets/'))
        const nonce = /<script type="importmap" nonce="([^"]+)"/u.exec(html)?.[1]
        expect(nonce).toBeTruthy()
        expect(document?.headers()['content-security-policy']).toContain(`'nonce-${nonce}'`)
        expect(document?.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
        expect(document?.headers()['content-security-policy']).not.toContain("'unsafe-eval'")
        expect(html).not.toContain(pinnedSource)
        expect((await firstSession).headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'")
        const icon = /rel="icon"[^>]+href="([^"]+)"/u.exec(html)?.[1] ?? expect.unreachable('Missing runtime favicon')
        expect(icon).toMatch(/^\/_runtime\/assets\/favicon-.+\.png$/u)
        const iconResponse = await page.request.get(origin + icon)
        expect(iconResponse.status()).toBe(200)
        expect(iconResponse.headers()['content-type']).toBe('image/png')
        const importMap = await page.locator('script[type="importmap"]').textContent() ?? '{}'
        const { imports } = v.object({ imports: v.record(v.string()) }).parse(JSON.parse(importMap))
        for (const prefix of ['/_modules/', '/_plugins/']) {
          const asset = Object.values(imports).find(path => path.startsWith(prefix)) ?? expect.unreachable('Missing ' + prefix + ' asset')
          expect((await page.request.get(origin + asset)).status()).toBe(200)
        }
        await browserExpect(page.getByRole('heading', { name: 'Realtime form' })).toBeVisible()
        await browserExpect(page.locator('html')).toHaveAttribute('data-wf-theme', 'system')
        expect(await page.locator('body').evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).backgroundColor))
          .toBe(mode === 'wizard' ? 'rgb(24, 35, 52)' : 'rgb(231, 242, 239)')
        expect(await page.locator('html').evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).getPropertyValue('--wf-color-primary').trim()))
          .toBe(mode === 'wizard' ? '#8fe0bc' : '#184d49')
        expect(await page.locator('html').evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).getPropertyValue('--untrusted-theme-marker'))).toBe('')
        expect(bootstrapHooks).toBeGreaterThan(0)
        const themeStyle = page.locator('head style[data-wf-form-css]')
        const formMain = page.locator('main')
        if (mode === 'single') {
          expect(await formMain.evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).maxInlineSize)).toBe('680px')
          await browserExpect(themeStyle).toHaveCount(1)
          expect(await themeStyle.evaluate(node => node.nonce)).toBe(nonce)
          expect(await formMain.evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).getPropertyValue('--runtime-theme-css').trim())).toBe('applied')
          expect(await page.getByRole('heading', { name: 'Realtime form' })
            .evaluate(node => node.ownerDocument.defaultView?.getComputedStyle(node).getPropertyValue('--runtime-theme-css'))).toBe('')
        } else {
          await browserExpect(themeStyle).toHaveCount(0)
        }

        if (validatorOnly) {
          expect(await (await firstSession).json()).toMatchObject({
            bootstrap: { registry: { tenantValidatorScripts: [{ name: 'show_request', source: pinnedSource }] } },
          })
        }
        const saved = v.object({ sessionToken: v.string(), bootstrap: v.object({ session: v.object({ id: v.string() }) }) })
          .parse(await (await firstSession).json())
        if (mode === 'single') {
          await browserExpect(page.locator('[data-wf-theme-image="logo"] canvas')).toHaveAttribute('data-preview-width', '3')
          await browserExpect(page.locator('[data-wf-theme-image="background"] canvas')).toHaveAttribute('data-preview-width', '3')
          const unselected = await page.request.get(`${origin}/api/public/v1/sessions/${saved.bootstrap.session.id}/media/${unused}/url`, {
            headers: { authorization: `Bearer ${saved.sessionToken}`, 'X-WF-Media-Transport': 'stream' },
          })
          expect(unselected.status()).toBe(404)
        }
        const requestField = page.getByRole('textbox', { name: 'Request' })
        const storedDraft = () => pool.query(
          'SELECT current_page_id, values FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2',
          [tenantId, saved.bootstrap.session.id],
        )
        const draftSaved = page.getByRole('status').filter({ hasText: 'Draft saved' })
        const next = page.getByRole('button', { name: 'Continue', exact: true })
        const back = page.getByRole('button', { name: 'Back', exact: true })
        if (mode === 'wizard') {
          await browserExpect(page.locator('[aria-current="step"]')).toHaveText('Request details')
          await browserExpect(page.getByText('Hidden details')).toHaveCount(0)
          await browserExpect(back).toHaveCount(0)
          await next.click()
          await browserExpect(requestField).toBeFocused()
          await browserExpect(requestField).toHaveAttribute('aria-invalid', 'true')
          await browserExpect(page.getByText('This field is required.')).toBeVisible()
          await browserExpect(page.getByRole('alert').filter({ hasText: 'Check the highlighted answers to continue.' })).toBeVisible()
        }
        if (validatorOnly) {
          await requestField.fill('Desk chair')
          await page.getByRole('button', { name: 'Send response', exact: true }).click()
          await browserExpect(page.getByText('Enter a standing desk request.')).toBeVisible()
          await browserExpect(requestField).toHaveAttribute('aria-invalid', 'true')
        }
        await requestField.fill('Standing desk')
        await browserExpect(requestField).toHaveValue('Standing desk')
        if (mode === 'wizard') {
          await next.click()
          await browserExpect(page.getByRole('heading', { name: 'Delivery details' })).toBeVisible()
          await browserExpect(page.locator('[aria-current="step"]')).toHaveText('Delivery details')
          await browserExpect(page.getByRole('textbox', { name: 'Skipped answer' })).toHaveCount(0)
          await browserExpect(draftSaved).toBeVisible()
          expect(await storedDraft()).toEqual([expect.objectContaining({ current_page_id: end,
            values: expect.objectContaining({ request: 'Standing desk' }) })])
          await context.setOffline(true)
          const deliveryNotes = page.getByRole('textbox', { name: 'Delivery notes' })
          await deliveryNotes.fill('Leave at reception')
          await browserExpect(page.getByText('Offline. Keep this tab open to save when you reconnect.')).toBeVisible()
          expect(await storedDraft()).not.toEqual([expect.objectContaining({ values: expect.objectContaining({ notes: 'Leave at reception' }) })])
          await context.setOffline(false)
          await browserExpect(draftSaved).toBeVisible()
          expect(await storedDraft()).toEqual([expect.objectContaining({ current_page_id: end,
            values: expect.objectContaining({ notes: 'Leave at reception' }) })])
          await browserExpect(requestField).toHaveCount(0)
          await back.click()
          await browserExpect(requestField).toHaveValue('Standing desk')
          await next.click()
        }
        const team = page.getByRole('textbox', { name: 'Team' })
        await browserExpect(team).toHaveValue('Operations')
        await browserExpect(team).not.toBeEditable()
        await browserExpect(page.getByText('Choose a date')).toBeVisible()
        if (mode === 'wizard') {
          const regionInput = page.getByRole('textbox', { name: 'Region' })
          const cityInput = page.getByRole('combobox', { name: 'City' })
          const sourcePath = '**/sessions/*/data-sources/choice-fixture/cities'
          await regionInput.fill('TR')
          await browserExpect(cityInput.getByRole('option', { name: 'Ankara', exact: true })).toHaveCount(1)
          await cityInput.selectOption('06')
          await regionInput.fill('TR-alt')
          await browserExpect(cityInput.getByRole('option', { name: 'Ankara centre', exact: true })).toHaveCount(1)
          await browserExpect(cityInput).toHaveValue('06')
          let allowOptions = () => {}
          const heldOptions = new Promise<void>(resolve => { allowOptions = resolve })
          await page.route(sourcePath, async route => { await heldOptions; await route.continue().catch(() => {}) }, { times: 1 })
          await regionInput.fill('DE')
          try {
            await browserExpect(page.getByText('Loading options…', { exact: true })).toBeVisible()
            await browserExpect(cityInput).toHaveValue('06')
          } finally { allowOptions() }
          await browserExpect(cityInput.getByRole('option', { name: 'Berlin', exact: true })).toHaveCount(1)
          await browserExpect(cityInput).toHaveValue('')
          await browserExpect(page.getByRole('status').filter({ hasText: 'Your previous selection is no longer available.' })).toBeVisible()
          await page.route(sourcePath, route => route.fulfill({ status: 503 }), { times: 1 })
          await regionInput.fill('EE')
          await browserExpect(page.getByText('Options could not be loaded.', { exact: true })).toBeVisible()
          await page.getByRole('button', { name: 'Try loading options again' }).click()
          await browserExpect(cityInput.getByRole('option', { name: 'Tallinn', exact: true })).toHaveCount(1)
          let allowOldOptions = () => {}
          const waitOldOptions = new Promise<void>(resolve => { allowOldOptions = resolve })
          await page.route(sourcePath, async route => {
            await waitOldOptions
            await route.fulfill({ json: [{ value: 'old', label: { en: 'Obsolete city' } }] }).catch(() => {})
          }, { times: 1 })
          const oldOptions = page.waitForRequest(request => request.url().endsWith('/data-sources/choice-fixture/cities') && request.postData()?.includes('OLD') === true)
          await regionInput.fill('OLD')
          await oldOptions
          try {
            await regionInput.fill('TR')
            await browserExpect(cityInput.getByRole('option', { name: 'Ankara', exact: true })).toHaveCount(1)
          } finally { allowOldOptions() }
          await browserExpect(cityInput.getByRole('option', { name: 'Obsolete city', exact: true })).toHaveCount(0)
          const review = page.getByRole('button', { name: 'Review answers' })
          const pickup = page.getByRole('radio', { name: 'Office pickup' })
          await review.click()
          await browserExpect(pickup).toBeFocused()
          await pickup.click()
          await browserExpect(page.getByText('Checking answer…', { exact: true })).toHaveCount(0)
          await review.click()
          await browserExpect(page.getByRole('heading', { name: 'Review your answers' })).toBeFocused()
          await browserExpect(pickup).toBeChecked()
          await browserExpect(pickup).toBeDisabled()
          await browserExpect(requestField).toHaveValue('Standing desk')
          await browserExpect(requestField).not.toBeEditable()
          await browserExpect(team).toHaveValue('Operations')
          await browserExpect(page.getByRole('heading', { name: 'Alternate request' })).toHaveCount(0)
          await page.getByRole('button', { name: 'Back to form' }).click()
          await browserExpect(page.getByRole('heading', { name: 'Delivery details' })).toBeVisible()
          await browserExpect(draftSaved).toBeVisible()
          const contactEmail = page.getByRole('textbox', { name: 'Contact email' })
          await contactEmail.fill('verified@example.test')
          await page.getByRole('button', { name: 'Verify email' }).click()
          const verification = page.getByRole('dialog', { name: 'Verify email' })
          await verification.getByRole('button', { name: 'Send code' }).click()
          const input = verification.getByLabel('Verification code')
          await browserExpect(input).toBeFocused()
          const correct = code ?? expect.unreachable('Expected delivered email code')
          await input.fill(String((Number(correct) + 1) % 1_000_000).padStart(6, '0'))
          await verification.getByRole('button', { name: 'Verify code' }).click()
          await browserExpect(verification.getByRole('alert')).toHaveText('The code is incorrect or has expired.')
          await input.fill(correct)
          await verification.getByRole('button', { name: 'Verify code' }).click()
          await browserExpect(page.getByText('Email verified', { exact: true })).toBeVisible()
          await browserExpect(contactEmail).toBeFocused()
          await browserExpect(contactEmail).toHaveValue('verified@example.test')
          await browserExpect(contactEmail).not.toBeEditable()
          await browserExpect(page.getByRole('textbox', { name: 'Delivery notes' })).toHaveValue('Leave at reception')
          const notesInput = page.getByRole('textbox', { name: 'Delivery notes' })
          await notesInput.fill('Declined')
          await browserExpect(page.getByText('Checking answer…', { exact: true })).toBeVisible()
          await browserExpect(page.getByText('Use a valid delivery note.', { exact: true })).toBeVisible()
          await review.click()
          await browserExpect(notesInput).toBeFocused()
          await page.route('**/sessions/*/remote-validate', route => route.fulfill({ status: 503 }), { times: 1 })
          await notesInput.fill('Retry this note')
          await browserExpect(page.getByText('The answer could not be checked.', { exact: true })).toBeVisible()
          const retryReply = page.waitForResponse(response => response.url().endsWith('/remote-validate') && response.status() === 200)
          await page.getByRole('button', { name: 'Try checking again', exact: true }).click()
          await retryReply
          await browserExpect(notesInput).not.toHaveAttribute('aria-invalid', 'true')
          let allowStaleReply = () => {}
          const waitStale = new Promise<void>(resolve => { allowStaleReply = resolve })
          const staleRequest = page.waitForRequest(request => request.url().endsWith('/remote-validate') && request.postData()?.includes('Old instructions') === true)
          const staleRoute = async (route: Parameters<Parameters<typeof page.route>[1]>[0]) => {
            await waitStale
            await route.fulfill({ json: { status: 'done', valid: false, data: null } }).catch(() => {})
          }
          await page.route('**/sessions/*/remote-validate', staleRoute, { times: 1 })
          await notesInput.fill('Old instructions')
          await staleRequest
          try {
            const currentReply = page.waitForResponse(response => response.url().endsWith('/remote-validate') && response.status() === 200)
            await notesInput.fill('Current instructions')
            await currentReply
          } finally { allowStaleReply() }
          await browserExpect(notesInput).toHaveValue('Current instructions')
          await browserExpect(notesInput).not.toHaveAttribute('aria-invalid', 'true')
          await browserExpect(page.getByText('Use a valid delivery note.', { exact: true })).toHaveCount(0)
          const selectLanguage = async (label: string, option: string) => {
            await page.getByRole('combobox', { name: label }).press('Enter')
            await page.getByRole('option', { name: option }).click()
          }
          await page.route('**/sessions/*/locale', route => route.fulfill({ status: 503 }), { times: 1 })
          await selectLanguage('Form language', 'Türkçe')
          await browserExpect(page.getByRole('alert').filter({ hasText: 'The language could not be changed. Try again.' })).toBeVisible()
          await browserExpect(page.locator('html')).toHaveAttribute('lang', 'en')
          let allowTranslation = () => {}
          const waitToTranslate = new Promise<void>(resolve => { allowTranslation = resolve })
          let translationStarted = () => {}
          const translating = new Promise<void>(resolve => { translationStarted = resolve })
          await page.route('**/sessions/*/locale', async route => {
            translationStarted()
            await waitToTranslate
            await route.continue()
          }, { times: 1 })
          await selectLanguage('Form language', 'العربية')
          await translating
          try {
            await browserExpect(page.getByRole('combobox', { name: 'Form language' })).toHaveAttribute('aria-busy', 'true')
            await page.getByRole('textbox', { name: 'Delivery notes' }).fill('Final delivery instruction')
          } finally { allowTranslation() }
          await browserExpect(page.locator('html')).toHaveAttribute('dir', 'rtl')
          await browserExpect(page.locator('html')).toHaveAttribute('lang', 'ar')
          await browserExpect(page.getByRole('heading', { name: 'تفاصيل التسليم' })).toBeVisible()
          await browserExpect(page.getByRole('textbox', { name: 'ملاحظات التسليم' })).toHaveValue('Final delivery instruction')
          await browserExpect(contactEmail).toHaveValue('verified@example.test')
          await browserExpect(contactEmail).not.toBeEditable()
          await browserExpect(page.getByRole('radio', { name: 'Office pickup' })).toBeChecked()
          expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
          await selectLanguage('Form language', 'Türkçe')
          await browserExpect(page.locator('html')).toHaveAttribute('dir', 'ltr')
          await browserExpect(page.locator('html')).toHaveAttribute('lang', 'tr')
          await browserExpect(page.getByRole('combobox', { name: 'Form dili' })).toHaveText('Türkçe')
          await browserExpect(page.getByRole('heading', { name: 'Delivery details' })).toBeVisible()
          await browserExpect(page.getByRole('textbox', { name: 'Delivery notes' })).toHaveValue('Final delivery instruction')
          await page.getByRole('button', { name: 'Daha sonra devam et' }).click()
          const dialog = page.getByRole('dialog', { name: 'Daha sonra devam edin' })
          const email = dialog.getByLabel('E-posta adresi')
          await email.fill('preview@example.test')
          const send = dialog.getByRole('button', { name: 'Bağlantıyı gönder' })
          await send.click()
          await browserExpect(dialog.getByRole('alert')).toHaveText('E-posta şu anda gönderilemiyor. Taslağınız kaydedildi.')
          await browserExpect(email).toHaveValue('preview@example.test')
          expect(await storedDraft()).toEqual([expect.objectContaining({ current_page_id: end,
            values: expect.objectContaining({ notes: 'Final delivery instruction', delivery: 'pickup' }) })])
          expect(emailed).toBeUndefined()
          mailReady = true
          await send.click()
          await browserExpect(dialog.getByRole('status')).toHaveText('Devam bağlantısı e-posta adresinize gönderildi.')
          expect(emailLocale).toBe('tr')
          const done = dialog.getByRole('button', { name: 'Tamam' })
          await browserExpect(done).toBeFocused()
          await done.press('Enter')
        } else {
          await browserExpect(page.getByRole('combobox', { name: 'Form language' })).toHaveCount(0)
          await browserExpect(page.getByRole('button', { name: 'Continue later' })).toHaveCount(0)
          await browserExpect(page.getByRole('button', { name: 'Verify email' })).toHaveCount(0)
          await browserExpect(draftSaved).toHaveCount(0)
          expect(await storedDraft()).toEqual([])
        }
        expect(await page.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
        expect(html).toContain('@wrongform/plugin-core-fields/runtime')
        expect(html).toContain('/_plugins/core-fields/0.34.0/runtime.js')
        expect(html).toContain('<link rel="modulepreload" href="/_plugins/core-fields/0.34.0/runtime.js?v=')
        expect(attempts).toEqual([{ version: older, cookie: undefined }])
        expect(await page.locator('iframe').count()).toBe(0)
        const sessions = () => pool.query('SELECT form_version_id FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId])
        expect(await sessions()).toEqual([{ form_version_id: older }])

        await page.route('**/api/public/v1/sessions', async route => {
          await publish(newer)
          await route.fallback()
        }, { times: 1 })
        await page.goto(url)
        await browserExpect(page.getByRole('heading', { name: 'The form has changed' })).toBeVisible()
        expect(await sessions()).toEqual([{ form_version_id: older }])
        const nextDocument = page.waitForResponse(response => response.url() === url && response.request().isNavigationRequest())
        await page.getByRole('button', { name: 'Open again' }).click()
        expect((await nextDocument).headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'")
        await browserExpect(page.getByRole('heading', { name: 'Realtime form' })).toBeVisible()
        await browserExpect(page.getByText('This field is currently unavailable.')).toHaveCount(mode === 'wizard' ? 1 : 3)
        await browserExpect(page.getByText('Some fields could not be loaded.')).toBeVisible()
        await browserExpect(page.getByRole('textbox')).toHaveCount(0)
        expect(await page.locator('script[type="importmap"]').textContent()).not.toContain('@wrongform/plugin-core-fields/runtime')
        expect(await sessions()).toEqual(expect.arrayContaining([{ form_version_id: older }, { form_version_id: newer }]))
        expect(attempts).toEqual([{ version: older, cookie: undefined }, { version: older, cookie: undefined }, { version: newer, cookie: undefined }])
        if (mode === 'wizard') {
          for (const path of ['/r/continue', '/e/editor']) {
            const malformed = await page.request.post(origin + path, {
              data: 'proof=%FF', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
            })
            expect(malformed.status()).toBe(400)
            expect(await malformed.json()).toMatchObject({ code: 'http.invalid_form' })
            expect(malformed.headers()['set-cookie']).toBeUndefined()
          }
          const sample = createOpaqueToken()
          for (const path of ['/a/', '/s/', '/r/', '/e/']) expect((await page.request.get(origin + path + sample)).status()).toBe(404)
          for (const [path, title] of [['/a/review', 'Review request'], ['/s/status', 'Track response']] as const) {
            const shell = await page.request.get(origin + path)
            expect(shell.status()).toBe(200)
            expect(shell.headers()['cache-control']).toBe('no-store')
            expect(shell.headers()['referrer-policy']).toBe('no-referrer')
            const body = await shell.text()
            expect(body).toContain(title)
          }
          const missingResume = await page.request.get(origin + '/r')
          expect(missingResume.status()).toBe(404)
          expect(missingResume.headers()['referrer-policy']).toBe('no-referrer')
          const api = origin + '/api/public/v1/sessions'
          const emailedResume = emailed ?? expect.unreachable('Expected an emailed resume address')
          expect(emailedResume.pathname).toBe('/r/review')
          const resumeUrl = origin + emailedResume.pathname + emailedResume.hash
          const proof = emailedResume.hash.slice(1)
          const head = await page.request.head(resumeUrl)
          expect(head.status()).toBe(200)
          expect(head.headers()['referrer-policy']).toBe('no-referrer')
          expect(head.headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'")
          expect((await page.request.get(origin + '/r/' + proof)).status()).toBe(404)
          const runtimeAsset = /\/_plugins\/core-fields\/[^/]+\/runtime\.js\?v=[A-Za-z0-9_-]{43}$/u
          const resumed = await browser.newPage({ locale: 'tr-TR', viewport: { width: 390, height: 844 } })
          try {
            const exchanges: number[] = []
            const continuations: string[] = []
            resumed.on('pageerror', failure => errors.push(failure.message))
            resumed.on('response', response => { if (response.url() === api + '/resume') exchanges.push(response.status()) })
            resumed.on('request', request => { if (request.url() === origin + '/r/continue') continuations.push(request.method()) })
            const review = await resumed.goto(resumeUrl)
            expect(review?.status()).toBe(200)
            expect(review?.url()).toBe(origin + '/r/review')
            await browserExpect(resumed.getByRole('heading', { name: 'Formunuza devam edin' })).toBeVisible()
            await browserExpect(resumed.getByRole('textbox')).toHaveCount(0)
            expect(await resumed.goto(origin + '/r/review#unavailable')).toBeNull()
            await browserExpect(resumed.getByRole('button', { name: 'Forma devam et' })).toHaveCount(0)
            await browserExpect(resumed.getByText('Bu devam bağlantısı artık kullanılamıyor.')).toBeVisible()
            await resumed.goBack()
            await browserExpect(resumed.getByRole('button', { name: 'Forma devam et' })).toBeVisible()
            expect(continuations).toEqual([])
            expect(exchanges).toEqual([])
            const assetAttempts: string[] = []
            const unavailable = async (route: Route) => {
              assetAttempts.push(route.request().method())
              await route.fulfill({ status: 503 })
            }
            await resumed.route(runtimeAsset, unavailable)
            const prepared = resumed.waitForResponse(response => response.url() === origin + '/r/continue')
            await resumed.getByRole('button', { name: 'Forma devam et' }).click()
            const continued = await prepared
            expect(continued.status()).toBe(200)
            expect(continued.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
            expect(new URLSearchParams(continued.request().postData() ?? '').get('proof')).toBe(proof)
            await browserExpect(resumed.getByRole('heading', { name: 'Form alanları yüklenemedi' })).toBeVisible()
            expect(assetAttempts).toEqual(['HEAD'])
            expect(exchanges).toEqual([200])
            expect(resumed.url()).toBe(origin + '/r')
            const documentStart = await resumed.evaluate(() => performance.timeOrigin)
            const retry = resumed.getByRole('button', { name: 'Tekrar aç', exact: true })
            await retry.press('Enter')
            await expect.poll(() => assetAttempts).toEqual(['HEAD', 'HEAD'])
            await browserExpect(resumed.getByRole('heading', { name: 'Form alanları yüklenemedi' })).toBeVisible()
            await resumed.unroute(runtimeAsset, unavailable)
            await retry.press('Enter')
            await browserExpect(resumed.getByRole('heading', { name: 'Delivery details' })).toBeVisible()
            expect(await resumed.evaluate(() => performance.timeOrigin)).toBe(documentStart)
            expect(continuations).toEqual(['POST'])
            await browserExpect(resumed.getByRole('radio', { name: 'Office pickup' })).toBeChecked()
            await browserExpect(resumed.getByRole('textbox', { name: 'Delivery notes' })).toHaveValue('Final delivery instruction')
            await browserExpect(resumed.getByRole('textbox', { name: 'Contact email' })).toHaveValue('verified@example.test')
            await browserExpect(resumed.getByRole('textbox', { name: 'Contact email' })).not.toBeEditable()
            expect(exchanges).toEqual([200])
            expect(resumed.url()).toBe(origin + '/r')
            await browserExpect(resumed.locator('html')).toHaveAttribute('lang', 'tr')
            await resumed.getByRole('button', { name: 'Geri', exact: true }).click()
            await browserExpect(resumed.getByRole('textbox', { name: 'Request' })).toHaveValue('Standing desk')
            expect((await resumed.goto(resumeUrl))?.status()).toBe(200)
            await resumed.getByRole('button', { name: 'Forma devam et' }).click()
            await browserExpect(resumed.getByRole('heading', { name: 'Yeni bağlantı alın' })).toBeVisible()
            expect(exchanges).toEqual([200])
            expect(resumed.url()).toBe(origin + '/r/continue')
            await resumed.getByRole('button', { name: 'Yeni bağlantı gönder' }).click()
            await browserExpect(resumed.getByRole('status')).toContainText('e-postanızı kontrol edin')
            const refreshed = emailed ?? expect.unreachable('Expected the refreshed email')
            const fresh = new URL(refreshed.pathname + refreshed.hash, origin)
            expect(fresh.href).not.toBe(resumeUrl)
            expect((await resumed.goto(fresh.href))?.status()).toBe(200)
            await browserExpect(resumed.getByRole('button', { name: 'Forma devam et' })).toBeVisible()
          } finally { await resumed.close() }
          const editId = newId('sub')
          const token = createOpaqueToken()
          await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, session_id, link_id,
            "values", meta, edit_token_hash, edit_token_expires_at)
            SELECT $4, tenant_id, form_id, form_version_id, 1, id, link_id, $5::jsonb, '{}'::jsonb, $6, now() + interval '1 hour'
            FROM core.respondent_sessions WHERE tenant_id = $1 AND form_id = $2 AND form_version_id = $3`,
          [tenantId, formId, older, editId, { request: 'Standing desk', team: 'Operations', notes: 'Original instructions',
            contact: 'verified@example.test', delivery: 'pickup', region: 'TR', city: '06' }, digestOpaqueToken(token)])
          const editor = await browser.newPage({ locale: 'tr-TR', viewport: { width: 390, height: 844 } })
          try {
            editor.on('pageerror', failure => errors.push(failure.message))
            const editDocument = await editor.request.post(origin + '/e/editor', { headers: { Origin: origin }, form: { proof: token } })
            expect(editDocument.status()).toBe(200)
            expect(editDocument.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
            expect(await editDocument.text()).not.toContain(pinnedSource)
            expect((await editor.goto(origin + '/e/review'))?.status()).toBe(200)
            const editorAssetAttempts: string[] = []
            interceptPluginAsset = request => {
              if (!runtimeAsset.test(request.url)) return
              editorAssetAttempts.push(request.method)
              return new Response(null, { status: 503 })
            }
            const posted = editor.waitForResponse(response => response.url() === origin + '/e/editor')
            await editor.locator('body').evaluate((body, proof) => {
              const document = body.ownerDocument
              const form = document.createElement('form')
              form.action = '/e/editor'
              form.method = 'post'
              const field = document.createElement('input')
              field.type = 'hidden'
              field.name = 'proof'
              field.value = proof
              form.append(field)
              body.append(form)
              form.requestSubmit()
            }, token)
            const receiptEditor = await posted
            expect(receiptEditor.status()).toBe(200)
            expect(receiptEditor.request().method()).toBe('POST')
            expect((await receiptEditor.request().allHeaders())['sec-fetch-site']).toBe('same-origin')
            expect(receiptEditor.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
            await browserExpect(editor.getByRole('heading', { name: 'Yanıt düzenleyicisi açılamadı.' })).toBeVisible()
            expect(editorAssetAttempts).toEqual(['HEAD'])
            interceptPluginAsset = undefined
            const editorDocumentStart = await editor.evaluate(() => performance.timeOrigin)
            await editor.getByRole('button', { name: 'Tekrar dene', exact: true }).press('Enter')
            await browserExpect(editor.getByRole('heading', { name: 'Yanıtınızı düzenleyin' })).toBeVisible()
            expect(await editor.evaluate(() => performance.timeOrigin)).toBe(editorDocumentStart)
            const field = editor.getByRole('textbox', { name: 'Delivery notes' })
            await browserExpect(field).toHaveValue('Original instructions')
            const declined = editor.waitForResponse(response => response.url().endsWith('/remote-validate')
              && response.request().postData()?.includes('Declined') === true)
            await field.fill('Declined')
            const rejected = await declined
            expect(await rejected.json()).toMatchObject({ status: 'done', valid: false })
            expect(rejected.status()).toBe(200)
            await browserExpect(editor.getByText('Geçerli bir teslimat notu yazın.', { exact: true })).toBeVisible()
            await field.fill('Updated instructions')
            await browserExpect(field).not.toHaveAttribute('aria-invalid', 'true')
            await editor.getByRole('button', { name: 'Değişiklikleri kaydet' }).click()
            await browserExpect(editor.getByText('Yanıt kaydedildi.', { exact: true })).toBeVisible()
            const [saved] = await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, editId])
            expect(saved?.values).toMatchObject({ notes: 'Updated instructions', contact: 'verified@example.test' })
            expect(await editor.locator('html').evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390)
            const correctionToken = createOpaqueToken()
            const correctionNonce = createOpaqueToken()
            const authorization = correctionToken + '.' + correctionNonce
            const correctionId = newId('cor')
            await pool.query(`UPDATE core.submissions SET respondent_email = 'verified@example.test', verified_email_hash = $3
              WHERE tenant_id = $1 AND id = $2`, [tenantId, editId, 'a'.repeat(64)])
            await pool.query(`INSERT INTO core.submission_correction_requests
              (id, tenant_id, submission_id, note, field_keys, token_digest, created_at, expires_at,
                authorization_nonce, authorization_digest, authorization_expires_at)
              VALUES ($1,$2,$3,'Teslimat notunu güncelleyin.',ARRAY['notes'],$4,now(),now() + interval '7 days',
                $5,$6,now() + interval '10 minutes')`,
            [correctionId, tenantId, editId, digestOpaqueToken(correctionToken), correctionNonce, digestOpaqueToken(authorization)])
            await editor.goto(origin + '/e/review#' + correctionToken)
            await browserExpect(editor.getByRole('button', { name: 'Yeni bağlantı gönder' })).toBeVisible()
            await editor.goto('about:blank')
            const review = await editor.goto(origin + '/e/review#' + authorization)
            expect(review?.url()).toBe(origin + '/e/review')
            expect(review?.headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'")
            const authorizePath = '/api/public/v1/response-edit/authorize'
            let releaseAuthorization!: () => void
            const pendingAuthorization = new Promise<void>(resolve => { releaseAuthorization = resolve })
            await editor.route('**' + authorizePath, async route => {
              await pendingAuthorization
              await route.abort()
            }, { times: 1 })
            const editorPosts: string[] = []
            editor.on('request', request => { if (request.url() === origin + '/e/editor') editorPosts.push(request.method()) })
            const startedAuthorization = editor.waitForRequest(request => new URL(request.url()).pathname === authorizePath)
            const abortedAuthorization = editor.waitForEvent('requestfailed', { predicate: request =>
              new URL(request.url()).pathname === authorizePath })
            try {
              await editor.getByRole('button', { name: 'Düzenleyiciyi aç' }).click()
              expect((await (await startedAuthorization).allHeaders()).authorization).toBe('Bearer ' + authorization)
              expect(await editor.goto(origin + '/e/review#unavailable')).toBeNull()
              await browserExpect(editor.getByRole('button', { name: 'Düzenleyiciyi aç' })).toHaveCount(0)
              await browserExpect(editor.getByText('Bu düzeltme bağlantısı kullanılamıyor.')).toBeVisible()
              expect((await abortedAuthorization).failure()).toMatchObject({ errorText: 'net::ERR_ABORTED' })
            } finally { releaseAuthorization() }
            expect(editorPosts).toEqual([])
            await editor.goBack()
            await browserExpect(editor.getByRole('button', { name: 'Düzenleyiciyi aç' })).toBeVisible()
            const editorDocument = editor.waitForResponse(response => response.url() === origin + '/e/editor')
            await editor.getByRole('button', { name: 'Düzenleyiciyi aç' }).click()
            const openedEditor = await editorDocument
            expect(openedEditor.status()).toBe(200)
            expect(openedEditor.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'")
            expect(openedEditor.headers()['cache-control']).toBe('no-store')
            expect(openedEditor.request().method()).toBe('POST')
            const forged = await editor.request.post(origin + '/e/editor', {
              headers: { Origin: 'https://other.example.test', 'Content-Type': 'application/x-www-form-urlencoded' },
              data: openedEditor.request().postData() ?? '',
            })
            expect(forged.status()).toBe(404)
            expect(forged.headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'")
            const opaque = await editor.request.post(origin + '/e/editor', {
              headers: { Origin: 'null', 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/x-www-form-urlencoded' },
              data: openedEditor.request().postData() ?? '',
            })
            expect(opaque.status()).toBe(404)
            await browserExpect(editor.getByText('Teslimat notunu güncelleyin.', { exact: true })).toBeVisible()
            await browserExpect(editor.getByRole('textbox', { name: 'Request' })).not.toBeEditable()
            await browserExpect(editor.getByRole('textbox', { name: 'Skipped answer' })).toHaveCount(0)
            await field.fill('Corrected instructions')
            const correctionSave = editor.waitForRequest(request => request.method() === 'PUT')
            await editor.getByRole('button', { name: 'Değişiklikleri kaydet' }).click()
            const savedRequest = await correctionSave
            expect(savedRequest.url()).toBe(origin + '/api/public/v1/response-edit')
            const editorProof = new URLSearchParams(openedEditor.request().postData() ?? '').get('proof')
            expect((await savedRequest.allHeaders()).authorization === 'Bearer ' + editorProof).toBe(true)
            await browserExpect(editor.getByRole('heading', { name: 'Düzeltme kaydedildi.' })).toBeVisible()
            const [completed] = await pool.query(`SELECT completed_at FROM core.submission_correction_requests WHERE tenant_id = $1 AND id = $2`,
            [tenantId, correctionId])
            expect(completed?.completed_at).toBeInstanceOf(Date)
            const consumed = await editor.request.post(origin + '/e/editor', { headers: { Origin: origin }, form: { proof: editorProof ?? '' } })
            expect(consumed.status()).toBe(404)
          } finally { await editor.close() }
        }
        expect(errors).toEqual([])
      } finally { await browser.close(); await server.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}, 60_000)
