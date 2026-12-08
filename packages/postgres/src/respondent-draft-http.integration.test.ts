import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { createHttpApp, createRespondentDraftRoute, createRespondentReadRoute, identifyAccessLink, startRespondentSession } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runFile = promisify(execFile)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([false, true])(
  'saves only authorized pages and editable values (sensitive publication %s)', async (sensitive) => {
  await withTestDatabase(async ({ pool, url: connection }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 123)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const draftKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('en')
    const pageId = base.pages[0]?.id ?? expect.unreachable('Missing draft page')
    const fields = ['request', 'locked', 'computed'].map(key => ({
      id: newId('nd'), key, kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 },
      ...(key === 'request' && sensitive && { sensitive: true }),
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
    const other = await issue(older)
    await publish(newer)
    const noDraft = await issue(newer)

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests },
        routes: [createRespondentReadRoute({ database, kernel, draftKeys }), createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys })],
      })
      const url = (id: string) => 'https://forms.example.test/api/public/v1/sessions/' + id
      const put = (id: string, input: object, bearer?: string) => app.fetch(new Request(url(id) + '/draft', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...(bearer && { Authorization: 'Bearer ' + bearer }) },
        body: JSON.stringify(input),
      }))
      const read = ({ session, token }: typeof write) => app.fetch(new Request(url(session.id), { headers: { Authorization: 'Bearer ' + token } }))
      const stored = () => pool.query(`
        SELECT values, encrypted_values, key_version FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2
      `, [tenantId, write.session.id])
      const input = { pageId, values: { request: 'Desk', locked: 'changed', computed: 'forged', unknown: 'unexpected' } }
      expect((await put(write.session.id, input)).status).toBe(401)
      expect((await put(write.session.id, { ...input, pageId: newId('pg') }, write.token)).status).toBe(422)
      expect((await put(noDraft.session.id, input, noDraft.token)).status).toBe(422)
      expect(await pool.query('SELECT session_id FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId])).toEqual([])

      if (sensitive) {
        await pool.query(`
          INSERT INTO core.respondent_drafts (session_id, tenant_id, values, current_page_id, expires_at)
          VALUES ($1,$2,'{"request":"Legacy desk"}',$3,$4)
        `, [write.session.id, tenantId, pageId, write.session.expiresAt])
        expect(await (await read(write)).json()).toMatchObject({ draft: { values: { request: 'Legacy desk' } } })
      }
      const first = await put(write.session.id, input, write.token)
      expect(first.status).toBe(204)
      expect(first.headers.get('cache-control')).toBe('no-store')
      expect(await stored()).toEqual([sensitive
        ? { values: {}, encrypted_values: expect.any(Uint8Array), key_version: 1 }
        : { values: { request: 'Desk', locked: 'Original' }, encrypted_values: null, key_version: null }])
      const answer = sensitive ? 'synthetic-protected-draft-marker-tJ6hK3' : 'Chair'
      expect((await put(write.session.id, { pageId, values: { request: answer } }, write.token)).status).toBe(204)
      const bootstrap = await read(write)
      expect(bootstrap.status).toBe(200)
      expect(await bootstrap.json()).toMatchObject({ form: { versionId: older }, draft: { values: { request: answer, locked: 'Original' }, pageId } })
      expect(await pool.query('SELECT expires_at FROM core.respondent_drafts WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ expires_at: write.session.expiresAt }])
      if (sensitive) {
        if (process.env.WRONGFORM_PGDUMP_TESTS === '1') {
          const target = new URL(connection)
          const directory = await mkdtemp(join(tmpdir(), 'wf-protected-draft-dump-'))
          try {
            const path = join(directory, 'protected.sql')
            await runFile('pg_dump', ['--format=plain', '--no-password', '--file', path], { env: {
              ...process.env, PGHOST: target.hostname, PGPORT: target.port, PGUSER: target.username,
              PGPASSWORD: target.password, PGDATABASE: target.pathname.slice(1),
            } })
            const dump = await readFile(path, 'utf8')
            expect(dump).toContain(write.session.id)
            expect(dump).not.toContain(answer)
            expect(dump).not.toContain('Legacy desk')
          } finally { await rm(directory, { recursive: true, force: true }) }
        }
        await pool.query(`
          INSERT INTO core.respondent_drafts (session_id, tenant_id, values, current_page_id, expires_at, encrypted_values, key_version)
          SELECT $3, tenant_id, values, current_page_id, expires_at, encrypted_values, key_version
          FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2
        `, [tenantId, write.session.id, other.session.id])
        const rejected = await read(other)
        expect(rejected.ok).toBe(false)
        expect(await rejected.text()).not.toContain(answer)
      }
    } finally { await kernel.stop() }
  })
})
