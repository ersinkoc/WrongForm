import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { v } from '@oxog/vld'
import { choicePropsSchema, createIdentitySessions, createOpaqueToken, createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema,
  EventProcessor, newId, Outbox, runCoreMigrations, systemRolePermissions } from '@wrongform/kernel'
import type { DatabasePool, TenantContentRouter } from '@wrongform/kernel'
import { createFormEmailRenderer, createHttpApp, createRespondentEditRoutes, createSessionAuthenticator, createSubmissionCorrectionRoute,
  createSubmissionDetailRoute, createSubmissionEditContextRoute, registerSubmissionCorrectionDelivery, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { protectVerifiedResponseEmail } from './verified-response-test-fixture.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([
  { mode: 'shared', protection: 'ordinary' }, { mode: 'shared', protection: 'encrypted' },
  { mode: 'assigned', protection: 'encrypted' },
] as const)('creates one private correction request for the $mode response ($protection)', { timeout: 35_000 }, async ({ mode, protection }) => {
  await withTestDatabase(async ({ pool: source }) => {
    if (mode === 'shared') await exerciseCorrection(source, source, protection)
    else await withTestDatabase(async ({ pool }) => exerciseCorrection(pool, source, protection))
  })
})

async function exerciseCorrection(pool: DatabasePool, source: DatabasePool, protection: 'ordinary' | 'encrypted') {
  await runCoreMigrations(source)
  const masterKey = Buffer.alloc(32, 99)
  const { database: primary, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(source, masterKey)
  const assigned = pool !== source
  if (assigned) {
    await runCoreMigrations(pool)
    const [form] = await source.query('SELECT workspace_id FROM core.forms WHERE tenant_id = $1 AND id = $2', [tenantId, formId])
    const workspace = v.string().parse(form?.workspace_id)
    await source.query("UPDATE core.tenants SET db_target = 'dedicated:correction-fixture' WHERE id = $1", [tenantId])
    await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('realtime-test','Assigned','{}')")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'assigned','Assigned','realtime-test','active')", [tenantId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Assigned')", [workspace, tenantId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      VALUES ($1,$2,$3,'assigned-form','Assigned form','published',$4,'fixture')`, [formId, tenantId, workspace, emptySchema('tr')])
  }
  const database = assigned ? identityDatabase(pool, ['migrations']) : primary
  const content: Pick<TenantContentRouter, 'read' | 'write'> | undefined = assigned ? {
    read: (id, _, run) => database.withTenant(id, run, { snapshot: true }),
    write: (id, _, run) => database.withTenant(id, run),
  } : undefined
  const base = emptySchema('tr')
  const field = (key: string, type: string, readonly = false) => ({
    id: newId('nd'), key, kind: 'field', type: `core-fields/${type}`, typeVersion: 1, props: {}, layout: { span: 12 }, logic: { readonly },
  })
  const schema = (key: string) => {
    const fields = [field(key, 'text'), field('outside', 'text'), field('proof', 'file'),
      field('reference', 'text', true), { ...field('dependent', 'text'), logic: { value: 'outside' } }]
    return { ...base, pages: base.pages.map(page => ({ ...page, children: fields.map(node => node.id) })),
      nodes: Object.fromEntries(fields.map(node => [node.id, node])) }
  }
  const original = newId('fv')
  const current = newId('fv')
  await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
    VALUES ($3,$1,$2,1,$5::jsonb,'original',$7::jsonb,0,'test'), ($4,$1,$2,2,$6::jsonb,'new',$7::jsonb,0,'test')`,
  [tenantId, formId, original, current, schema('original'), schema('new_field'), { 'core-fields': '1.0.0' }])
  await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, current])
  const receiptToken = createOpaqueToken()
  const id = newId('sub')
  const unverified = newId('sub')
  await pool.query(`INSERT INTO core.submissions (id, tenant_id, form_id, form_version_id, number, "values", meta, respondent_email, verified_email_hash, edit_token_hash, edit_token_expires_at)
    VALUES ($1,$3,$4,$5,1,'{"original":"Before","outside":"Keep","dependent":"Keep"}','{}','verified@example.test',$6,$7,now() + interval '1 hour'),
      ($2,$3,$4,$5,2,'{"original":"Unknown"}','{}','unverified@example.test',NULL,NULL,NULL)`,
  [id, unverified, tenantId, formId, original, 'a'.repeat(64), digestOpaqueToken(receiptToken)])
  const contactKeys = protection === 'encrypted' ? await protectVerifiedResponseEmail(database, masterKey, {
    tenantId, formId, versionId: original, submissionId: id, address: 'verified@example.test',
  }, primary) : undefined
  if (assigned) {
    await source.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($1,$2,$3,1,$4,'original','{}',0,'fixture')`, [original, tenantId, formId, schema('original')])
    await source.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,values,meta,edit_token_hash,edit_token_expires_at)
      VALUES ($1,$2,$3,$4,1,'{}','{}',$5,now() + interval '1 hour')`,
    [id, tenantId, formId, original, digestOpaqueToken(receiptToken)])
  }
  await source.query("UPDATE core.roles SET permissions = ARRAY['submissions:read'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
  await source.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status)
    VALUES ('core-fields','1.0.0','core','{}','installed')`)
  await source.query("INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,'core-fields',true)", [tenantId])
  const realKernel = await createWrongformKernel({ directory: process.cwd(), database: primary, plugins: [], hookLogger: { warn() {}, error() {} } })
  const kernel = { ...realKernel, isCurrentPlugin: (plugin: string) => plugin === 'core-fields' }
  const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), valueSchema: () => v.string().nullable(), exprType: 'string' }
  kernel.registries.fields.registerForReload('core-fields', text)
  const attachment = { ...text, name: 'file', exprType: 'file' }
  kernel.registries.fields.registerForReload('core-fields', attachment)
  try {
    const sessions = createIdentitySessions(primary, { masterKey })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
    const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
      rateLimiter: createRateLimiter(primary, { secret: masterKey }),
      routes: [createSubmissionDetailRoute(kernel, undefined, content), createSubmissionEditContextRoute(kernel, undefined, content),
        createSubmissionCorrectionRoute(kernel, masterKey, content), ...createRespondentEditRoutes(primary, kernel, undefined, undefined, undefined, content)] })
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
    const [member] = await source.query('SELECT user_id FROM core.memberships WHERE tenant_id = $1 AND role_id = $2', [tenantId, roleId])
    const { user_id: userId } = v.object({ user_id: v.string() }).parse(member)
    await source.query("INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Elsewhere')", [sibling, tenantId])
    await source.query(`INSERT INTO core.workspace_grants (id,tenant_id,workspace_id,principal_type,principal_id,permissions)
      VALUES ($1,$2,$3,'user',$4, ARRAY['submissions:edit'])`, [newId('grt'), tenantId, sibling, userId])
    expect((await send()).status).toBe(404)
    await source.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    expect((await send(id, input, 'stale', '"' + '1'.repeat(64) + '"')).status).toBe(409)
    expect((await send(id, input, '')).status).toBe(422)
    for (const key of ['new_field', 'proof', 'reference']) {
      expect((await send(id, { ...input, fieldKeys: [key] }, key)).status).toBe(422)
    }
    const managerContext = (target: string) => app.fetch(new Request(url(target) + '/edit-context', { headers: { cookie } }))
    const verifiedContext = await managerContext(id)
    expect(verifiedContext.headers.get('etag')).toBe(tag)
    expect(await verifiedContext.json()).toMatchObject({ correction: { verifiedRecipient: true, fields: [
      { key: 'original', label: { tr: 'original' } }, { key: 'outside', label: { tr: 'outside' } },
    ] } })
    expect(await (await managerContext(unverified)).json()).toMatchObject({ correction: { verifiedRecipient: false } })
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

    const tokenKey = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-correction.v1', 32))
    const proof = (correctionId: string) => createHmac('sha256', tokenKey).update(JSON.stringify([tenantId, id, correctionId])).digest('base64url')
    const locatorToken = proof(receipt.id)
    if (assigned) {
      const locator = createHash('sha256').update('wrongform.response.edit-route.v1:' + locatorToken).digest('hex')
      expect(await source.query('SELECT route_digest FROM core.response_edit_locations WHERE tenant_id = $1', [tenantId]))
        .toEqual([{ route_digest: locator }])
      expect(await source.query('SELECT id FROM core.submission_correction_requests WHERE tenant_id = $1', [tenantId])).toEqual([])
      await source.query('DELETE FROM core.response_edit_locations WHERE tenant_id = $1 AND route_digest = $2', [tenantId, locator])
    }
    await source.query("INSERT INTO core.installation_settings (public_url) VALUES ('https://forms.example.test')")
    const sendCorrection = vi.fn<Parameters<typeof registerSubmissionCorrectionDelivery>[0]['send']>().mockResolvedValue(undefined)
    const consumer = registerSubmissionCorrectionDelivery({ consumers: kernel.events.consumers, masterKey,
      send: sendCorrection, publicUrl: 'https://fallback.example.test', render: await createFormEmailRenderer(), ...(contactKeys && { contactKeys }) })
    const processor = new EventProcessor(new Outbox(database, kernel.events.catalog), kernel.events.consumers, undefined, primary)
    const delivered = async (correctionId: string) => {
      const [event] = await pool.query(`
        SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_correction_requested'
          AND payload->'data'->>'correctionId' = $2 ORDER BY occurred_at DESC, id DESC LIMIT 1
      `, [tenantId, correctionId])
      const calls = sendCorrection.mock.calls.length
      expect(await processor.consume(consumer.id, event?.payload)).toBe('consumed')
      expect(await processor.consume(consumer.id, event?.payload)).toBe('duplicate')
      expect(sendCorrection).toHaveBeenCalledTimes(calls + 1)
      const message = sendCorrection.mock.calls.at(-1)?.[1]
      expect(message).toMatchObject({ to: 'verified@example.test', data: {}, template: 'form-correction' })
      expect(message?.content?.text).not.toContain(input.note)
      expect(message?.content?.text).toContain('https://forms.example.test/e/review#' + proof(correctionId) + '.')
      return message?.content?.text.match(/\/e\/review#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
        ?? expect.unreachable('Expected an emailed authorization proof')
    }
    const publicEdit = 'https://forms.example.test/api/public/v1/edit/'
    const bearerEdit = 'https://forms.example.test/api/public/v1/response-edit'
    const bearer = (value: string) => ({ Authorization: 'Bearer ' + value })
    const request = (value: string, operation: string) => app.fetch(new Request(bearerEdit + '/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json', ...bearer(value) }, body: '{}',
    }))
    const legacy = (value: string, operation: string) => app.fetch(new Request(publicEdit + value + '/' + operation, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    }))
    const authorize = async (emailProof: string) => {
      const opened = await legacy(emailProof, 'authorize')
      expect(opened.status).toBe(200)
      return v.object({ editToken: v.string() }).parse(await opened.json()).editToken
    }
    const initialProof = await delivered(receipt.id)
    expect((await app.fetch(new Request(publicEdit + createOpaqueToken()))).status).toBe(401)
    expect((await app.fetch(new Request(publicEdit + locatorToken))).status).toBe(401)
    expect((await app.fetch(new Request(publicEdit + initialProof))).status).toBe(401)
    expect((await request(locatorToken, 'authorize')).status).toBe(401)
    const [window] = await pool.query(`SELECT extract(epoch FROM authorization_expires_at - clock_timestamp())::float8 AS remaining
      FROM core.submission_correction_requests WHERE tenant_id = $1 AND id = $2`, [tenantId, receipt.id])
    expect(window?.remaining).toBeGreaterThan(580)
    expect(window?.remaining).toBeLessThanOrEqual(600)
    await pool.query(`UPDATE core.submission_correction_requests SET authorization_expires_at = clock_timestamp() - interval '1 second'
      WHERE tenant_id = $1 AND id = $2`, [tenantId, receipt.id])
    expect((await request(initialProof, 'authorize')).status).toBe(401)
    const refreshed = assigned ? await legacy(locatorToken, 'refresh') : await request(locatorToken, 'refresh')
    expect(refreshed.status).toBe(204)
    const freshProof = await delivered(receipt.id)
    expect(freshProof).not.toBe(initialProof)
    const exchanges = await Promise.all([request(freshProof, 'authorize'), request(freshProof, 'authorize')])
    expect(exchanges.map(response => response.status).sort()).toEqual([200, 401])
    const authorization = exchanges.find(response => response.ok) ?? expect.unreachable('Expected an authorized editor')
    const { editToken: token } = v.object({ editToken: v.string() }).parse(await authorization.json())
    const opened = await app.fetch(new Request(bearerEdit, { headers: bearer(token) }))
    expect(opened.status).toBe(200)
    expect(opened.headers.get('etag')).toBe(tag)
    const view = v.object({ expiresAt: v.string() }).parse(await opened.clone().json())
    expect(Date.parse(view.expiresAt)).toBeLessThan(Date.parse(receipt.expiresAt))
    expect(await opened.json()).toMatchObject({ form: { versionId: original }, correction: { note: input.note, fieldKeys: ['original'] } })
    const sendEdit = (values: object, url = '', method = 'PUT') => app.fetch(new Request(bearerEdit + url, {
      method, headers: { 'content-type': 'application/json', 'if-match': tag, ...bearer(token) }, body: JSON.stringify(values),
    }))
    const outside = await sendEdit({ values: { outside: 'Overwrite this' } })
    expect(outside.status).toBe(422)
    expect(await outside.json()).toMatchObject({ code: 'validation.correction_scope' })
    expect((await sendEdit({ path: ['outside'], q: '', values: {} }, '/options', 'POST')).status).toBe(422)
    expect((await sendEdit({ path: ['outside'], validatorId: 'core-fields/remote', values: {} }, '/remote-validate', 'POST')).status).toBe(422)
    expect((await sendEdit({ values: { original: 'Before' } })).status).toBe(422)
    const [unused] = await pool.query('SELECT completed_at FROM core.submission_correction_requests WHERE tenant_id = $1 AND id = $2', [tenantId, receipt.id])
    expect(unused?.completed_at).toBeNull()
    const saves = await Promise.all(['One', 'Two'].map(original => sendEdit({ values: { original } })))
    expect(saves.filter(response => response.status === 200)).toHaveLength(1)
    expect([401, 409]).toContain(saves.find(response => response.status !== 200)?.status)
    const [saved] = await pool.query(`SELECT s."values", c.completed_at FROM core.submissions s JOIN core.submission_correction_requests c
      ON c.tenant_id = s.tenant_id AND c.submission_id = s.id WHERE s.tenant_id = $1 AND s.id = $2 AND c.id = $3`,
    [tenantId, id, receipt.id])
    expect(saved).toMatchObject({ values: { original: expect.stringMatching(/^(One|Two)$/u), outside: 'Keep' }, completed_at: expect.any(Date) })
    expect((await app.fetch(new Request(publicEdit + token))).status).toBe(401)
    expect((await app.fetch(new Request(publicEdit + receiptToken))).status).toBe(200)
    expect(await pool.query(`SELECT type, actor->>'type' AS actor FROM core.submission_events WHERE tenant_id = $1 AND type IN ('edited','correction_completed') ORDER BY type`, [tenantId]))
      .toEqual([{ type: 'correction_completed', actor: 'respondent' }, { type: 'edited', actor: 'respondent' }])

    const latest = await revision(id)
    const ask = async (fieldKeys: string[] | null, key: string) => {
      const result = await send(id, { note: 'Update the reference', fieldKeys }, key, latest)
      expect(result.status).toBe(201)
      return v.object({ id: v.string() }).parse(await result.json()).id
    }
    const selected = await ask(['outside'], 'one-field')
    const all = await ask(null, 'all-fields')
    const selectedEditor = await authorize(await delivered(selected))
    const allEditor = await authorize(await delivered(all))
    const saveOutside = (editor: string) => app.fetch(new Request(publicEdit + editor, {
      method: 'PUT', headers: { 'content-type': 'application/json', 'if-match': latest }, body: JSON.stringify({ values: { outside: 'Changed' } }),
    }))
    const derived = await saveOutside(selectedEditor)
    expect(derived.status).toBe(422)
    expect(await derived.json()).toMatchObject({ code: 'validation.correction_scope', issues: [{ path: ['dependent'] }] })
    expect((await app.fetch(new Request(publicEdit + selectedEditor))).status).toBe(200)
    expect((await saveOutside(allEditor)).status).toBe(200)
    const [updated] = await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
    expect(updated?.values).toMatchObject({ outside: 'Changed', dependent: 'Changed' })
    await pool.query(`UPDATE core.submission_correction_requests SET created_at = now() - interval '8 days', expires_at = now() - interval '1 day', authorization_expires_at = now() - interval '1 day'
      WHERE tenant_id = $1 AND id = $2`, [tenantId, selected])
    expect((await app.fetch(new Request(publicEdit + selectedEditor))).status).toBe(401)
    // Correction setup must not access the sealed values, even when their key is unavailable.
    await pool.query(`UPDATE core.submissions SET encrypted_values = decode('a1', 'hex'), key_version = 99
      WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
    const protectedTag = await revision(id)
    expect((await send(id, input, 'protected-stale', latest)).status).toBe(409)
    expect((await send(id, { ...input, fieldKeys: ['new_field'] }, 'protected-invalid', protectedTag)).status).toBe(422)
    const protectedRequest = await send(id, input, 'protected-correction', protectedTag)
    expect(protectedRequest.status, await protectedRequest.clone().text()).toBe(201)
    await expect(pool.query(`SELECT action FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2
      AND action = 'submission.sensitive_read'`, [tenantId, id])).resolves.toEqual([])
  } finally { await kernel.stop() }
}

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps renewed email correction proofs and edits on the original response in two organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const database = identityDatabase(pool, ['outbox', 'tenancy'])
    const masterKey = Buffer.alloc(32, 197)
    const origin = 'https://forms.example.test'
    const validatorId = 'core-fields/correction-validate'
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    try {
      await pool.query("INSERT INTO core.plans (id,name,limits) VALUES ('correction-matrix','Correction matrix','{}')")
      await pool.query("INSERT INTO core.installation_settings (public_url) VALUES ($1)", [origin])
      await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status)
        VALUES ('core-fields','1.0.0','core','{}','installed')`)
      const text = { name: 'text', kind: 'field', version: 1, propsSchema: v.strictObject({}), valueSchema: () => v.string().nullable(), exprType: 'string' }
      const choice = { ...text, name: 'choice', propsSchema: choicePropsSchema }
      kernel.registries.fields.registerForReload('core-fields', text)
      kernel.registries.fields.registerForReload('core-fields', choice)
      const labels = new Map<string, string>()
      const validator = { name: 'correction-validate', paramsSchema: v.strictObject({ candidate: v.string().min(1) }),
        timeoutMs: 1_000, cacheTtlSeconds: 0,
        async run(_params: unknown, { tenantId }: { tenantId: string }) {
          return { valid: true, data: { label: labels.get(tenantId) ?? expect.unreachable('Expected the organization label') } }
        },
      }
      kernel.registries.remoteValidators.registerForReload('core-fields', validator)
      const active = { ...kernel, isCurrentPlugin: (id: string, candidate: string | null) =>
        (id === 'core-fields' && candidate === null) || kernel.isCurrentPlugin?.(id, candidate) === true }
      const sessions = createIdentitySessions(database, { masterKey })
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected PostgreSQL authorization')
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createSubmissionDetailRoute(active), createSubmissionCorrectionRoute(active, masterKey), ...createRespondentEditRoutes(database, active)] })
      const send = vi.fn<Parameters<typeof registerSubmissionCorrectionDelivery>[0]['send']>().mockResolvedValue(undefined)
      const delivery = registerSubmissionCorrectionDelivery({ consumers: kernel.events.consumers, masterKey,
        send, publicUrl: origin, render: await createFormEmailRenderer() })
      const processor = new EventProcessor(new Outbox(database, kernel.events.catalog), kernel.events.consumers, undefined, database)
      async function request(path: string, status: number, method = 'GET', headers?: Record<string, string>, body?: object) {
        const response = await app.fetch(new Request(origin + path, { method,
          headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
          ...(body && { body: JSON.stringify(body) }),
        }))
        const code = response.status === status ? '' : v.object({ code: v.string() }).safeParse(await response.json()).data?.code
        expect(response.status, `${method} ${code ?? ''}`).toBe(status)
        return response
      }
      async function organization(slug: string, label: string, transport: 'legacy' | 'bearer') {
        const tenantId = newId('tnt')
        const workspaceId = newId('ws')
        const formId = newId('frm')
        const original = newId('fv')
        const current = newId('fv')
        const id = newId('sub')
        const userId = newId('usr')
        const roleId = newId('rol')
        const datasetId = newId('ds')
        const email = `recipient@${slug}.example.test`
        const note = `Correct the ${label} response`
        const answer = newId('nd')
        const office = newId('nd')
        const outside = newId('nd')
        const base = emptySchema('en')
        const field = { kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 } }
        const schema = { ...base, pages: base.pages.map(page => ({ ...page, children: [answer, office, outside] })), nodes: {
          [answer]: { ...field, id: answer, key: 'answer', validations: [{ id: validatorId, params: { candidate: { $expr: 'answer' } } }] },
          [office]: { ...field, id: office, key: 'office', type: 'core-fields/choice',
            props: { optionsSource: { kind: 'dataset', datasetKey: 'office', valueColumn: 'code', labelColumn: 'name' } } },
          [outside]: { ...field, id: outside, key: 'outside' },
        } }
        const values = { answer: `Original ${label}`, office: 'main', outside: `Keep ${label}` }
        labels.set(tenantId, label)
        await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
          VALUES ($1,$2,$2,'correction-matrix','active')`, [tenantId, slug])
        await pool.query('INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,$3)', [workspaceId, tenantId, slug])
        await pool.query('INSERT INTO core.users (id,name,email) VALUES ($1,$2,$3)', [userId, slug, `reviewer@${slug}.example.test`])
        await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions,is_system) VALUES ($1,$2,'reviewer','Reviewer',$3,true)",
          [roleId, tenantId, systemRolePermissions.reviewer])
        await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
          [newId('mem'), tenantId, userId, roleId])
        await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
          VALUES ($1,$2,$3,'intake',$4,'published',$5,$6)`, [formId, tenantId, workspaceId, slug, base, userId])
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$3,$4,1,$5,'original','{"core-fields":"1.0.0"}',0,$7),($2,$3,$4,2,$6,'current','{}',0,$7)`,
        [original, current, tenantId, formId, schema, base, userId])
        await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, current])
        await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'core-fields',true)", [tenantId])
        await pool.query(`INSERT INTO core.datasets (id,tenant_id,key,name,columns,row_key_column,active_version,row_count)
          VALUES ($1,$2,'office','Office',$3,'code',1,1)`, [datasetId, tenantId,
          [{ key: 'code', label: 'Code', type: 'string' }, { key: 'name', label: 'Name', type: 'string' }]])
        await pool.query('INSERT INTO core.dataset_versions (tenant_id,dataset_id,version,row_count) VALUES ($1,$2,1,1)', [tenantId, datasetId])
        await pool.query("INSERT INTO core.dataset_rows (tenant_id,dataset_id,version,row_key,data) VALUES ($1,$2,1,'main',$3)",
          [tenantId, datasetId, { code: 'main', name: label }])
        await pool.query("INSERT INTO core.dataset_search (tenant_id,dataset_id,version,column_key,row_key,search_text) VALUES ($1,$2,1,'name','main',$3)",
          [tenantId, datasetId, label.toLowerCase()])
        await pool.query(`INSERT INTO core.submissions
          (id,tenant_id,form_id,form_version_id,number,"values",meta,respondent_email,verified_email_hash)
          VALUES ($1,$2,$3,$4,1,$5,'{}',$6,$7)`, [id, tenantId, formId, original, values, email, createHash('sha256').update(email).digest('hex')])
        const member = await sessions.issue(userId, { mfaSatisfied: true })
        await sessions.switchTenant(member, tenantId)
        const headers = { cookie: sessionCookies(member).map(value => value.split(';', 1)[0]).join('; '), 'X-WF-CSRF': member.csrfToken }
        const detail = `/api/v1/submissions/${id}`
        const tag = (await request(detail, 200, 'GET', headers)).headers.get('etag') ?? expect.unreachable('Expected a response revision')
        return { tenantId, id, label, email, note, original, transport, values, headers, detail, tag }
      }
      const north = await organization('north-correction', 'North Office', 'legacy')
      const south = await organization('south-correction', 'South Office', 'bearer')
      async function proofFor(tenantId: string, email: string, correctionId: string) {
        const [event] = await pool.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND type = 'core.notify_correction_requested'
          AND payload->'data'->>'correctionId' = $2 ORDER BY occurred_at DESC, id DESC LIMIT 1`, [tenantId, correctionId])
        expect(await processor.consume(delivery.id, event?.payload)).toBe('consumed')
        const message = send.mock.calls.at(-1)?.[1]
        expect(message?.to).toBe(email)
        return message?.content?.text.match(/\/e\/review#([A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43})/u)?.[1]
          ?? expect.unreachable('Expected the local correction proof')
      }
      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        const input = { note: current.note, fieldKeys: ['answer', 'office'] }
        const headers = { ...current.headers, 'Idempotency-Key': 'correction-matrix-request', 'If-Match': current.tag }
        await request(foreign.detail + '/request-changes', 404, 'POST', headers, input)
        const created = await request(current.detail + '/request-changes', 201, 'POST', headers, input)
        const { id: correctionId } = v.object({ id: v.string() }).parse(await created.json())
        const { tenantId, email } = current
        const first = await proofFor(tenantId, email, correctionId)
        const locator = first.split('.')[0] ?? expect.unreachable('Expected the locator')
        const access = (proof: string, status: number, method = 'GET', suffix = '', body?: object, tag?: string) => {
          const path = current.transport === 'legacy' ? '/api/public/v1/edit/' + proof : '/api/public/v1/response-edit'
          return request(path + suffix, status, method, {
            ...(current.transport === 'bearer' && { Authorization: 'Bearer ' + proof }), ...(tag && { 'If-Match': tag }),
          }, body)
        }
        await access(first, 401)
        await pool.query(`UPDATE core.submission_correction_requests SET authorization_expires_at = clock_timestamp() - interval '1 second'
          WHERE tenant_id = $1 AND id = $2`, [tenantId, correctionId])
        await access(first, 401, 'POST', '/authorize', {})
        await access(locator, 204, 'POST', '/refresh', {})
        const refreshed = await proofFor(tenantId, email, correctionId)
        expect(refreshed === first).toBe(false)
        const exchanged = await access(refreshed, 200, 'POST', '/authorize', {})
        const { editToken } = v.object({ editToken: v.string() }).parse(await exchanged.json())
        await access(refreshed, 401, 'POST', '/authorize', {})
        const view = await access(editToken, 200)
        expect(view.headers.get('etag')).toBe(current.tag)
        expect(await view.json()).toMatchObject({ form: { versionId: current.original }, values: current.values,
          correction: { note: current.note, fieldKeys: ['answer', 'office'] } })
        const options = { path: ['office'], q: '', values: {} }
        await access(editToken, 409, 'POST', '/options', options, foreign.tag)
        expect(await (await access(editToken, 200, 'POST', '/options', options, current.tag)).json())
          .toEqual([{ value: 'main', label: { en: current.label } }])
        const validation = { path: ['answer'], validatorId, values: { answer: `New ${current.label}` } }
        await access(editToken, 409, 'POST', '/remote-validate', validation, foreign.tag)
        expect(await (await access(editToken, 200, 'POST', '/remote-validate', validation, current.tag)).json())
          .toMatchObject({ valid: true, data: { label: current.label } })
        const foreignBefore = await pool.query('SELECT "values", revision FROM core.submissions WHERE tenant_id = $1 AND id = $2',
          [foreign.tenantId, foreign.id])
        await access(editToken, 409, 'PUT', '', { values: validation.values }, foreign.tag)
        const denied = await access(editToken, 422, 'PUT', '', { values: { outside: 'Outside the scope' } }, current.tag)
        expect(await denied.json()).toMatchObject({ code: 'validation.correction_scope' })
        await access(editToken, 200, 'PUT', '', { values: validation.values }, current.tag)
        await access(editToken, 401)
        expect(await pool.query('SELECT "values", revision FROM core.submissions WHERE tenant_id = $1 AND id = $2',
          [foreign.tenantId, foreign.id])).toEqual(foreignBefore)
        expect(await pool.query(`SELECT s."values", c.completed_at FROM core.submissions s JOIN core.submission_correction_requests c
          ON c.tenant_id = s.tenant_id AND c.submission_id = s.id WHERE s.tenant_id = $1 AND s.id = $2 AND c.id = $3`,
        [tenantId, current.id, correctionId])).toEqual([{ values: { ...current.values, ...validation.values }, completed_at: expect.any(Date) }])
      }
      expect(send.mock.calls.map(([, message]) => message.to)).toEqual([north.email, north.email, south.email, south.email])
    } finally { await kernel.stop() }
  })
})
