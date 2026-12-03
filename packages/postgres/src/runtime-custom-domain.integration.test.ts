import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySchema, newId, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import { createCustomDomainRouter, createHttpApp, createRuntimeLinkRoutes, loadRuntimeSpa } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const main = 'https://forms.example.test'
const custom = 'https://feedback.example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('opens a verified host only within the organization that registered it', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 29))
    const versionId = newId('fv')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4,'fixture','{}',0,'test')
    `, [versionId, tenantId, formId, emptySchema('en')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    await pool.query('INSERT INTO core.installation_settings (public_url) VALUES ($1)', [main])
    const domain = newId('dom')
    await pool.query(`
      INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
      VALUES ($1,$2,'feedback.example.test',$3,now())
    `, [domain, tenantId, '0'.repeat(64)])
    const dir = await mkdtemp(join(tmpdir(), 'wrongform-custom-domain-'))
    try {
      await writeFile(join(dir, 'index.html'), '<!doctype html><html lang="en"><head><title>WrongForm</title><!-- wrongform:import-map --></head><body><div id="wf-root"></div></body></html>')
      const requests = new RequestContextStore()
      const runtime = await loadRuntimeSpa(dir, { importMap: async () => ({ imports: {}, integrity: {} }) })
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests, customDomains: createCustomDomainRouter(database, new URL(main)) },
        routes: [runtime.route, ...createRuntimeLinkRoutes({ database, requests, runtime })],
      })
      const fetchPage = (url: string, headers?: Record<string, string>) => app.fetch(new Request(url, { ...(headers && { headers }) }), '127.0.0.1')
      const alias = await fetchPage(custom + '/realtime-form')
      expect(alias.status).toBe(200)
      expect(await alias.text()).toContain('name="wrongform-public-path" content="/f/realtime-test/realtime-form"')
      const direct = await fetchPage(custom + '/f/realtime-test/realtime-form')
      expect(direct.status).toBe(200)
      expect((await fetchPage(custom + '/f/other/realtime-form')).status).toBe(404)
      expect((await fetchPage(custom + '/api/v1/openapi.json')).status).toBe(404)
      const management = await fetchPage(custom + '/admin/forms/a?private=query')
      expect(management.status).toBe(303)
      expect(management.headers.get('location')).toBe(main + '/admin/')
      expect((await fetchPage('https://unknown.example.test/realtime-form', { 'X-Forwarded-Host': new URL(custom).hostname })).status).toBe(404)
      expect((await fetchPage(main + '/f/realtime-test/realtime-form')).status).toBe(200)
      expect((await fetchPage('http://127.0.0.1:3000/healthz')).status).toBe(200)

      await pool.query("UPDATE core.tenant_domains SET archived_at = now() WHERE id = $1", [domain])
      expect((await fetchPage(custom + '/realtime-form')).status).toBe(404)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
}, 25_000)
