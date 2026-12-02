import { apply, planFormRestore } from '@wrongform/builder-core'
import type { FormSchema } from '@wrongform/builder-core'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createDraftRoutes, createFormPublicationRoutes, createHttpApp, createSessionAuthenticator } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('restores a saved version once and retains the current publication', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 60)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const older = newId('fv')
    const latest = newId('fv')
    const otherForm = newId('frm')
    const otherVersion = newId('fv')
    const blank = emptySchema('en')
    const first = blank.pages[0] ?? expect.unreachable('Expected the blank page')
    const field = newId('nd')
    const desired: FormSchema = { ...blank, pages: [{ ...first, children: [field] }], nodes: {
      [field]: { id: field, kind: 'field', type: 'sample/input', typeVersion: 1, key: 'name', props: {}, layout: { span: 12 }, label: { en: 'Old name' } },
    } }
    const current: FormSchema = { ...blank, pages: [{ ...first, title: { en: 'New draft' } }],
      print: { ...blank.print, showQr: true } }
    await pool.query(`INSERT INTO core.forms (id, tenant_id, workspace_id, title, slug, status, draft_schema, created_by)
      SELECT $3, tenant_id, workspace_id, 'Other form', 'other-form', 'draft', draft_schema, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, otherForm])
    const store = (id: string, target: string, version: number, schema: FormSchema) => pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      SELECT $3, tenant_id, id, $4::int, $5::jsonb, repeat('a',64), '{}'::jsonb, $4::int, created_by FROM core.forms WHERE tenant_id = $1 AND id = $2
    `, [tenantId, target, id, version, schema])
    await store(older, formId, 1, desired)
    await store(latest, formId, 2, current)
    await store(otherVersion, otherForm, 1, current)
    await pool.query(`UPDATE core.forms SET current_version_id = $3, status = 'published', draft_rev = 14, draft_schema = $4::jsonb
      WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, latest, current])

    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected the tenant authorizer')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [...createFormPublicationRoutes(kernel), ...createDraftRoutes(kernel)],
      })
      const post = (path: string, input: object, key?: string) => app.fetch(new Request(`http://127.0.0.1/api/v1/forms/${formId}/${path}`, {
        method: 'POST', headers: { cookie, 'X-WF-CSRF': csrfToken, 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
        body: JSON.stringify(input),
      }))
      const restore = (versionId: string, expectedDraftRev: number, key?: string) => post('restore', { versionId, expectedDraftRev }, key)
      const plan = planFormRestore(current, desired) ?? expect.unreachable()
      expect((await post('ops', { baseRev: 14, tx: { txId: 'external-restore', source: 'system', ops: [{ opId: 'attempt', op: plan }] } })).status).toBe(422)
      expect((await restore(older, 13)).status).toBe(409)
      expect((await restore(otherVersion, 14)).status).toBe(404)
      const attempts = await Promise.all([restore(older, 14, 'same-restore'), restore(older, 14, 'same-restore')])
      const outputs: unknown[] = await Promise.all(attempts.map(result => result.json()))
      expect(attempts.map(result => result.status), JSON.stringify(outputs)).toEqual([200, 200])
      expect(outputs).toEqual([{ rev: 15, restored: true }, { rev: 15, restored: true }])
      const other = await restore(older, 15, 'identical-version')
      expect(other.status).toBe(200)
      expect(await other.json()).toEqual({ rev: 15, restored: false })
      expect(await pool.query(`SELECT draft_schema AS draft, draft_rev::text AS rev, current_version_id AS published, status
        FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId])).toEqual([{ draft: desired, rev: '15', published: latest, status: 'published' }])
      const rows = await pool.query(`SELECT source, payload, inverse->0 AS inverse FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2`, [tenantId, formId])
      expect(rows).toHaveLength(1)
      const record = rows[0] ?? expect.unreachable()
      expect(record).toMatchObject({ source: 'system', payload: plan })
      expect(apply(desired, record.inverse)).toMatchObject({ success: true, data: { schema: current } })
      expect(await pool.query(`SELECT id, schema FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version`,
        [tenantId, formId])).toEqual([{ id: older, schema: desired }, { id: latest, schema: current }])
      expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'form.version_restored'`,
        [tenantId])).toEqual([{ data: { versionId: older, draftRev: 15 } }])
      await pool.query("UPDATE core.roles SET permissions = ARRAY['forms:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await restore(latest, 15)).status).toBe(403)
    } finally { await kernel.stop() }
  })
})
