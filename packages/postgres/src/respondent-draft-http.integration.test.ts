import { createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createRespondentDraftRoute, createRespondentReadRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('saves only authorized published page and editable values for a form that enables drafts', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 123))
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('en')
    const pageId = base.pages[0]?.id ?? expect.unreachable('Missing draft page')
    const fields = ['request', 'locked', 'computed'].map(key => ({
      id: newId('nd'), key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
      ...(key === 'computed' && { logic: { value: "'calculated'" } }),
    }))
    const enabled = { ...base, settings: { ...base.settings, saveAndResume: { enabled: true, emailLink: true, ttlDays: 2 } },
      nodes: Object.fromEntries(fields.map(node => [node.id, node])),
      pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })) }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'fixture','{}',0,'test'), ($2,$3,$4,2,$6::jsonb,'fixture','{}',0,'test')
    `, [older, newer, tenantId, formId, enabled, base])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing public link')
    await pool.query(`
      UPDATE core.access_links SET prefill = '{"locked":"Original"}', locked_keys = ARRAY['locked']
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, location.linkId])
    async function issue(expectedVersionId: string) {
      const result = await startRespondentSession({ database, location, expectedVersionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected respondent session')
    }
    await publish(older)
    const write = await issue(older)
    await publish(newer)
    const noDraft = await issue(newer)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests },
        routes: [createRespondentReadRoute({ database, kernel }), createRespondentDraftRoute({ database, requests: kernel.requests })],
      })
      const url = (id: string) => 'https://forms.example.test/api/public/v1/sessions/' + id
      const put = (id: string, input: object, bearer?: string) => app.fetch(new Request(url(id) + '/draft', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) },
        body: JSON.stringify(input),
      }))
      const input = { pageId, values: { request: 'Desk', locked: 'changed', computed: 'forged', unknown: 'unexpected' } }
      expect((await put(write.session.id, input)).status).toBe(401)
      expect((await put(write.session.id, { ...input, pageId: newId('pg') }, write.token)).status).toBe(422)
      expect((await put(noDraft.session.id, input, noDraft.token)).status).toBe(422)
      expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])).toEqual([])

      const first = await put(write.session.id, input, write.token)
      expect(first.status).toBe(204)
      expect(first.headers.get('cache-control')).toBe('no-store')
      expect(await pool.query('SELECT values FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenantId, write.session.id]))
        .toEqual([{ values: { request: 'Desk', locked: 'Original' } }])
      expect((await put(write.session.id, { pageId, values: { request: 'Chair' } }, write.token)).status).toBe(204)
      const bootstrap = await app.fetch(new Request(url(write.session.id), { headers: { Authorization: 'Bearer ' + write.token } }))
      expect(bootstrap.status).toBe(200)
      expect(await bootstrap.json()).toMatchObject({ form: { versionId: older }, draft: { values: { request: 'Chair', locked: 'Original' }, pageId } })
      expect(await pool.query('SELECT values, expires_at FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ values: { request: 'Chair', locked: 'Original' }, expires_at: write.session.expiresAt }])
    } finally { await kernel.stop() }
  })
})
