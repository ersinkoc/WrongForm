import { v } from '@oxog/vld'
import { createOpaqueToken, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentLocaleRoute, createRespondentReadRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reopens the original respondent publication and draft with its own bearer and lifetime', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId, cookie } = await seedRealtimeForm(pool, Buffer.alloc(32, 121))
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('en')
    const pageId = base.pages[0]?.id ?? expect.unreachable('Missing fixture page')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture','{}',0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
    `, [older, newer, tenantId, formId, { ...base, settings: { ...base.settings, locales: ['en', 'fr-CA'], saveAndResume: { enabled: true, emailLink: true, ttlDays: 3 } } },
      emptySchema('tr')])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    const loc = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing fixture link')
    const hourAgo = new Date(Date.now() - 3_600_000)
    async function issue(expectedVersionId: string) {
      const result = await startRespondentSession({ database, location: loc, expectedVersionId, now: hourAgo, requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected a respondent session')
    }
    await publish(older)
    const previous = await issue(older)
    await pool.query(`
      INSERT INTO core.respondent_drafts (session_id, tenant_id, values, current_page_id, expires_at)
      VALUES ($1,$2,'{"request":"Desk"}',$3,$4)
    `, [previous.session.id, tenantId, pageId, previous.session.expiresAt])
    await publish(newer)
    const current = await issue(newer)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        routes: [createRespondentReadRoute({ database, kernel }), createRespondentLocaleRoute({ database, kernel })],
      })
      const get = (id: string, token?: string) => app.fetch(new Request('https://forms.example.test/api/public/v1/sessions/' + id, {
        headers: { cookie, ...(token && { Authorization: 'Bearer ' + token }), 'Accept-Language': 'tr' },
      }))
      expect((await get(previous.session.id)).status).toBe(401)
      expect((await get(previous.session.id, current.token)).status).toBe(401)
      expect((await get(previous.session.id, previous.session.id + '.' + createOpaqueToken())).status).toBe(401)

      const resumed = await get(previous.session.id, previous.token)
      expect(resumed.status).toBe(200)
      expect(resumed.headers.get('cache-control')).toBe('no-store')
      const body = await resumed.text()
      expect(body).not.toContain(previous.token)
      expect(JSON.parse(body)).toMatchObject({
        session: { id: previous.session.id, locale: 'en', nowAnchor: hourAgo.toISOString(), expiresAt: previous.session.expiresAt.toISOString() },
        form: { id: formId, versionId: older, version: 1 },
        draft: { values: { request: 'Desk' }, pageId },
        linkContext: { prefill: {}, url: {} },
      })
      const chooseLocale = (locale: string, token?: string) => app.fetch(new Request(
        'https://forms.example.test/api/public/v1/sessions/' + previous.session.id + '/locale', {
          method: 'PATCH', headers: { cookie, ...(token && { Authorization: 'Bearer ' + token }), 'Content-Type': 'application/json' },
          body: JSON.stringify({ locale }),
        },
      ))
      expect((await chooseLocale('fr-CA')).status).toBe(401)
      expect((await chooseLocale('fr-CA', current.token)).status).toBe(401)
      expect((await chooseLocale('tr', previous.token)).status).toBe(422)
      expect((await chooseLocale('fr-FR', previous.token)).status).toBe(422)
      const changed = await chooseLocale('fr-ca', previous.token)
      expect(changed.status).toBe(200)
      expect(changed.headers.get('cache-control')).toBe('no-store')
      const translated = await changed.json()
      expect(translated).toEqual({ ...JSON.parse(body), session: { ...JSON.parse(body).session, locale: 'fr-CA' } })
      expect(await (await get(previous.session.id, previous.token)).json()).toEqual(translated)
      const refreshed = await get(current.session.id, current.token)
      expect(refreshed.status).toBe(200)
      const result = v.object({ session: v.object({ expiresAt: v.iso.datetime() }) }).parse(await refreshed.json())
      expect(Date.parse(result.session.expiresAt)).toBeGreaterThan(current.session.expiresAt.getTime())
      await pool.query("UPDATE core.respondent_sessions SET expires_at = statement_timestamp() - INTERVAL '1 second' WHERE tenant_id = $1 AND id = $2",
        [tenantId, current.session.id])
      expect((await get(current.session.id, current.token)).status).toBe(401)
      await pool.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND id = $2", [tenantId, loc.linkId])
      expect((await get(previous.session.id, previous.token)).status).toBe(410)
      expect((await chooseLocale('en', previous.token)).status).toBe(410)
      await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
      expect((await get(previous.session.id, previous.token)).status).toBe(401)
    } finally { await kernel.stop() }
  })
})
