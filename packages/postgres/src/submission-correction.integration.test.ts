import { v } from '@oxog/vld'
import { createIdentitySessions, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionAuthenticator, createSubmissionCorrectionRoute, createSubmissionDetailRoute } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates one private correction request for the original verified recipient', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 99)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const base = emptySchema('tr')
    const field = (key: string, type: string, readonly = false) => ({
      id: newId('nd'), key, kind: 'field', type: `core-fields/${type}`, typeVersion: 1, props: {}, layout: { span: 12 }, logic: { readonly },
    })
    const schema = (key: string) => {
      const fields = [field(key, 'text'), field('proof', 'file'), field('reference', 'text', true)]
      return { ...base, pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })),
        nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
    }
    const original = newId('fv')
    const current = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($3,$1,$2,1,$5::jsonb,'original','{}',0,'test'), ($4,$1,$2,2,$6::jsonb,'new','{}',0,'test')`,
    [tenantId, formId, original, current, schema('original'), schema('new_field')])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, current])
    const id = newId('sub')
    const unverified = newId('sub')
    await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta, respondent_email, verified_email_hash)
      VALUES ($1,$3,$4,$5,1,'{"original":"Before"}','{}','verified@example.test',$6),
        ($2,$3,$4,$5,2,'{"original":"Unknown"}','{}','unverified@example.test',NULL)`,
    [id, unverified, tenantId, formId, original, 'a'.repeat(64)])
    await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: [createSubmissionDetailRoute(kernel), createSubmissionCorrectionRoute(kernel, masterKey)] })
      const url = (target: string) => `https://forms.example.test/api/v1/submissions/${target}`
      const revision = async (target: string) => (await app.fetch(new Request(url(target), { headers: { cookie } }))).headers.get('etag')
        ?? expect.unreachable('Expected response revision')
      const tag = await revision(id)
      const input = { note: 'Private correction note', fieldKeys: ['original'] }
      const send = (target = id, body: object = input, key = 'request-once', etag = tag) => app.fetch(new Request(url(target) + '/request-changes', {
        method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json', 'if-match': etag, 'idempotency-key': key },
        body: JSON.stringify(body),
      }))
      expect((await send()).status).toBe(403)
      const sibling = newId('ws')
      const [member] = await pool.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
      const { user_id: userId } = v.object({ user_id: v.string() }).parse(member)
      await pool.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Elsewhere')", [sibling, tenantId])
      await pool.query(`INSERT INTO core.workspace_grants (id,tenant_id,workspace_id,principal_type,principal_id,permissions)
        VALUES ($1,$2,$3,'user',$4, ARRAY['submissions:edit'])`, [newId('grt'), tenantId, sibling, userId])
      expect((await send()).status).toBe(404)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await send(id, input, 'stale', '"' + '1'.repeat(64) + '"')).status).toBe(409)
      expect((await send(id, input, '')).status).toBe(422)
      for (const key of ['new_field', 'proof', 'reference']) {
        expect((await send(id, { ...input, fieldKeys: [key] }, key)).status).toBe(422)
      }
      const missing = await send(unverified, input, 'unverified', await revision(unverified))
      expect(missing.status).toBe(409)
      expect(await missing.json()).toMatchObject({ code: 'conflict.correction_recipient' })
      const results = await Promise.all([send(), send()])
      expect(results.map(response => response.status)).toEqual([201, 201])
      const receipt = v.strictObject({ id: v.string(), createdAt: v.iso.datetime(), expiresAt: v.iso.datetime() }).parse(await results[0]?.json())
      expect(await results[1]?.json()).toEqual(receipt)
      expect(Date.parse(receipt.expiresAt) - Date.parse(receipt.createdAt)).toBe(7 * 86_400_000)
      expect((await send(id, { ...input, note: 'Other note' })).status).toBe(409)
      const requests = await pool.query(`SELECT id, submission_id, note, field_keys, token_digest, completed_at FROM core.submission_correction_requests
        WHERE tenant_id = $1`, [tenantId])
      expect(requests).toEqual([{ id: receipt.id, submission_id: id, note: input.note, field_keys: input.fieldKeys,
        token_digest: expect.stringMatching(/^[0-9a-f]{64}$/u), completed_at: null }])
      expect(await pool.query(`SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_correction_requested'`, [tenantId]))
        .toEqual([{ data: { correctionId: receipt.id } }])
      expect(await pool.query(`SELECT data, actor FROM core.submission_events WHERE tenant_id = $1 AND type = 'correction_requested'`, [tenantId]))
        .toEqual([{ data: { correctionId: receipt.id }, actor: { type: 'user', id: userId } }])
      expect(await database.withTenant(newId('tnt'), tx => tx.query('SELECT id FROM core.submission_correction_requests'))).toEqual([])
    } finally { await kernel.stop() }
  })
}, 20_000)
