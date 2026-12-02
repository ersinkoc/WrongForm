import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createAccessToken, createHttpApp, createRuntimeLinkRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('serves anonymous public and private form documents without consuming use', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 95))
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        routes: createRuntimeLinkRoutes({ database, requests: kernel.requests }),
      })
      const origin = 'https://forms.example.test'
      const canonical = '/f/realtime-test/realtime-form'
      const fetch = (path: string, method = 'GET', language = 'en-US') => app.fetch(new Request(origin + path, {
        method, headers: { 'Accept-Language': language },
      }))
      const unknown = await fetch('/l/unknown')
      expect(unknown.status).toBe(404)
      expect(await unknown.text()).toContain('Form link not found')
      const pending = await fetch(canonical)
      expect(pending.status).toBe(410)
      expect(await pending.text()).not.toContain('Realtime form')

      const versionId = newId('fv')
      const base = emptySchema('en')
      const schema = { ...base, settings: { ...base.settings, locales: ['en', 'tr'], limits: {
        ...base.settings.limits, closedMessage: { en: 'Closed for today.', tr: 'Bugün kapalı <em>ekip</em>' },
      } } }
      await pool.query(`
        INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
        VALUES ($1, $2, $3, 1, $4::jsonb, 'fixture', '{}', 0, 'test')
      `, [versionId, tenantId, formId, schema])
      await pool.query(`
        UPDATE core.forms SET current_version_id = $3, status = 'published', title = 'Form <b>title</b>',
          draft_schema = $4::jsonb WHERE tenant_id = $1 AND id = $2
      `, [tenantId, formId, versionId, { ...schema, settings: { ...schema.settings, limits: {
        ...schema.settings.limits, closedMessage: { en: 'DRAFT ONLY' },
      } } }])

      const linkId = newId('lnk')
      const access = createAccessToken()
      await pool.query(`
        INSERT INTO core.access_links
          (id, tenant_id, form_id, kind, token_hash, prefill, max_submissions, created_by)
        VALUES ($1,$2,$3,'single_use',$4,'{"name":"Private prefill"}',1,'fixture')
      `, [linkId, tenantId, formId, access.tokenHash])
      const tokenPath = '/l/' + access.token
      for (const path of [canonical, tokenPath]) {
        const response = await fetch(path)
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toContain('text/html')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(response.headers.get('referrer-policy')).toBe('no-referrer')
        expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
        const html = await response.text()
        expect(html).toContain('Form &lt;b&gt;title&lt;/b&gt;')
        expect(html).not.toContain('Private prefill')
        expect(html).not.toContain(access.token)
        expect(html).not.toContain(access.tokenHash)
        expect(html).not.toContain('DRAFT ONLY')
        const nonce = /<style nonce="([^"]+)"/u.exec(html)?.[1]
        expect(nonce).toBeTruthy()
        expect(response.headers.get('content-security-policy')).toContain(`'nonce-${nonce}'`)
        const head = await fetch(path, 'HEAD')
        expect(head.status).toBe(200)
        expect(await head.text()).toBe('')
      }
      expect(await pool.query('SELECT used_count FROM core.access_links WHERE tenant_id = $1 AND form_id = $2', [tenantId, formId]))
        .toEqual([{ used_count: 0 }, { used_count: 0 }])

      await pool.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND id = $2", [tenantId, linkId])
      const paused = await fetch(tokenPath, 'GET', 'tr-TR;q=0.8, en-US;q=0.5')
      expect(paused.status).toBe(410)
      const localized = await paused.text()
      expect(localized).toContain('lang="tr"')
      expect(localized).toContain('Bugün kapalı &lt;em&gt;ekip&lt;/em&gt;')
      expect(localized).not.toContain('<em>')
      const explicitLang = await fetch(tokenPath + '?lang=en', 'GET', 'tr')
      expect(await explicitLang.text()).toContain('Closed for today.')

      await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
      expect((await fetch(canonical)).status).toBe(404)
      expect((await fetch(tokenPath)).status).toBe(404)
    } finally { await kernel.stop() }
  })
})
