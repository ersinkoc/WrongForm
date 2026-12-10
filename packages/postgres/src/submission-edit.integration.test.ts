import { v } from '@oxog/vld'
import { createIdentitySessions, createOpaqueToken, createRateLimiter, digestOpaqueToken, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, TenantResponseKeyStore } from '@wrongform/kernel'
import { createHttpApp, createProtectedResponseValues, createRespondentEditRoutes, createSessionAuthenticator, createSubmissionDetailRoute, createSubmissionEditContextRoute, createSubmissionEditOptionsRoute, createSubmissionMetadataRoute,
  identifyAccessLink, startRespondentSession } from '@wrongform/server'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const runInPostgres = test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')
const plugin = 'edit-fixture'
const validatorId = `${plugin}/eligible`
const base = emptySchema('en')

function schemaFor(title: string, extra: boolean) {
  const field = (key: string) => ({ id: newId('nd'), key, kind: 'field', type: `${plugin}/text`, typeVersion: 1, props: {}, layout: { span: 12 } })
  const rule = { id: validatorId, params: { candidate: { $expr: title }, proof: { $expr: 'locked' }, region: 'TR' } }
  const nodes = [{ ...field(title), logic: { required: true }, validations: [rule] }, { ...field('secret'), sensitive: true },
    { ...field('hidden'), logic: { visible: 'false' } }, { ...field('disabled'), logic: { enabled: 'false' }, validations: [rule] }, field('locked')]
  if (extra) nodes.push(field('current_only'))
  return { ...base, pages: base.pages.map(page => ({ ...page, children: nodes.map(node => node.id) })),
    nodes: Object.fromEntries(nodes.map(node => [node.id, node])) }
}

runInPostgres('revalidates edited values against their original publication and masks sensitive timeline values', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 84)
    const { database, tenantId, formId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const protection = createProtectedResponseValues(new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }])))
    const oldVersion = newId('fv')
    const currentVersion = newId('fv')
    await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
      VALUES ($3,$1,$2,1,$5::jsonb,'old',$7::jsonb,0,'fixture'), ($4,$1,$2,2,$6::jsonb,'current',$7::jsonb,0,'fixture')`,
    [tenantId, formId, oldVersion, currentVersion, schemaFor('original', false), schemaFor('renamed', true), { [plugin]: '0.1.0' }])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, oldVersion])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Expected fixture link')
    const started = await startRespondentSession({ database, location, expectedVersionId: oldVersion, now: new Date('2026-03-16T12:15:00Z'),
      requestedLocale: 'en', acceptLanguage: null })
    if (started.kind !== 'started') return expect.unreachable('Expected a started fixture')
    await pool.query(`UPDATE core.respondent_sessions SET locked_keys = ARRAY['locked'], initial_values = '{"locked":"Original lock"}'
      WHERE tenant_id = $1 AND id = $2`, [tenantId, started.session.id])
    await pool.query('UPDATE core.forms SET current_version_id = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, formId, currentVersion])
    const id = newId('sub')
    await pool.query(`INSERT INTO core.submissions (id,tenant_id,form_id,form_version_id,number,session_id,link_id,"values",meta)
      VALUES ($1,$2,$3,$4,1,$5,$6,'{"original":"Before","secret":"private before","locked":"Original lock"}','{"locale":"en"}')`,
    [id, tenantId, formId, oldVersion, started.session.id, started.link.id])
    await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
    const changeSensitivePermission = async (allowed: boolean) => pool.query(`
      UPDATE core.roles SET permissions = CASE WHEN $3::boolean THEN array_append(permissions, 'submissions:read_sensitive')
        ELSE array_remove(permissions, 'submissions:read_sensitive') END
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, roleId, allowed])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id,version,trust,manifest,status,candidate_digest)
      VALUES ($1,'0.1.0','core','{}','installed','edit-fixture')`, [plugin])
    await pool.query('INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,$2,true)', [tenantId, plugin])
    const realKernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const kernel = { ...realKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === plugin && candidate === 'edit-fixture' }
    try {
      const text = { name: 'text', kind: 'field', version: 1, exprType: 'string', propsSchema: v.strictObject({}),
        valueSchema: () => v.string().nullable(), normalize: (value: unknown) => typeof value === 'string' ? value.trim() : value }
      kernel.registries.fields.registerForReload(plugin, text)
      const paramsSchema = v.strictObject({ candidate: v.string(), proof: v.literal('Original lock'), region: v.literal('TR') })
      const checked: { candidate: string; actor: unknown }[] = []
      let probeForWriteLock = true
      let revokeSensitivePermissionDuringValidation = false
      let candidateEligible = false
      const validator = {
        name: 'eligible', paramsSchema, timeoutMs: 1000, cacheTtlSeconds: 0,
        async run({ candidate }: v.infer<typeof paramsSchema>) {
          checked.push({ candidate, actor: kernel.requests.require().actor })
          if (probeForWriteLock) await pool.query('SELECT id FROM core.submissions WHERE id = $1 FOR UPDATE NOWAIT', [id])
          if (revokeSensitivePermissionDuringValidation) await changeSensitivePermission(false)
          return { valid: candidate !== 'Declined' || candidateEligible }
        },
      }
      kernel.registries.remoteValidators.registerForReload(plugin, validator)
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createSubmissionDetailRoute(kernel, protection), createSubmissionMetadataRoute(kernel, database, protection),
          createSubmissionEditContextRoute(kernel, protection), createSubmissionEditOptionsRoute(kernel, protection),
          ...createRespondentEditRoutes(database, kernel, undefined, undefined, protection)] })
      const path = `https://forms.example.test/api/v1/submissions/${id}`
      const read = (limit?: number) => app.fetch(new Request(limit === undefined ? path : `${path}?limit=${limit}`, { headers: { cookie } }))
      const readContext = () => app.fetch(new Request(path + '/edit-context', { headers: { cookie } }))
      const patch = (tag: string, values: object, status = 'in_review') => app.fetch(new Request(path, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': tag, cookie, 'x-wf-csrf': csrfToken },
        body: JSON.stringify({ values, status }),
      }))
      const firstTag = (await read()).headers.get('etag') ?? expect.unreachable('Missing fixture revision')
      expect((await readContext()).status).toBe(403)
      expect((await patch(firstTag, { original: 'Denied' })).status).toBe(403)
      const choices = await app.fetch(new Request(path + '/edit-options', {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': firstTag, cookie, 'x-wf-csrf': csrfToken },
        body: JSON.stringify({ path: ['original'], q: '', values: {} }),
      }))
      expect(choices.status).toBe(403)
      const metadata = await app.fetch(new Request(path, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': firstTag, cookie, 'x-wf-csrf': csrfToken },
        body: JSON.stringify({ tags: ['triaged'] }),
      }))
      expect(metadata.status).toBe(200)
      const tag = metadata.headers.get('etag') ?? expect.unreachable('Missing metadata revision')
      await changeSensitivePermission(true)
      const context = await readContext()
      expect(context.status).toBe(200)
      expect(context.headers.get('etag')).toBe(tag)
      expect(await context.json()).toMatchObject({ form: { id: formId, versionId: oldVersion }, lockedKeys: ['locked'],
        session: { locale: 'en', nowAnchor: '2026-03-16T12:15:00.000Z' }, values: { original: 'Before' } })
      await expect(pool.query(`
        SELECT data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2 AND action = 'submission.sensitive_read'
      `, [tenantId, id])).resolves.toEqual([{ data: {} }])
      const readEditState = () => Promise.all([
        pool.query(`
          SELECT "values", encrypted_values, key_version, revision, content_revision
          FROM core.submissions WHERE tenant_id = $1 AND id = $2
        `, [tenantId, id]),
        pool.query(`
          SELECT id, actor, data FROM core.submission_events
          WHERE tenant_id = $1 AND submission_id = $2 ORDER BY id
        `, [tenantId, id]),
        pool.query(`
          SELECT id, payload FROM core.outbox
          WHERE tenant_id = $1 AND type = 'submission.updated' ORDER BY id
        `, [tenantId]),
      ])
      const retainedEditState = await readEditState()
      revokeSensitivePermissionDuringValidation = true
      expect((await patch(tag, { original: 'Permission changed' })).status).toBe(403)
      revokeSensitivePermissionDuringValidation = false
      await expect(readEditState()).resolves.toEqual(retainedEditState)
      await changeSensitivePermission(true)
      expect((await patch(tag, { original: null })).status).toBe(422)
      expect(await (await read()).json()).toMatchObject({ status: 'new', values: { original: 'Before' } })
      const update = await patch(tag, { original: '  After  ', secret: 'private after', locked: 'client overwrite', hidden: 'client hidden',
        disabled: 'client disabled', renamed: 'client current', current_only: 'client current' })
      expect(update.status).toBe(200)
      expect((await patch(tag, { original: 'Stale' })).status).toBe(409)
      expect(await (await read()).json()).toMatchObject({ status: 'in_review', versionId: oldVersion,
        values: { original: 'After', secret: 'private after', locked: 'Original lock' } })
      const [stored] = await pool.query('SELECT "values" FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      expect(stored?.values).toEqual({ original: 'After', locked: 'Original lock' })
      const events = await pool.query("SELECT data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2 AND type = 'edited'", [tenantId, id])
      expect(events).toEqual([{ data: { changes: [{ key: 'original', from: 'Before', to: 'After' },
        { key: 'secret', from: '[REDACTED]', to: '[REDACTED]' }] } }])
      expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.updated'", [tenantId]))
        .toEqual([{ data: { by: 'admin', changedKeys: ['original', 'secret'] } }])

      const token = createOpaqueToken()
      await pool.query(`UPDATE core.submissions SET edit_token_hash = $3, edit_token_expires_at = now() + interval '1 hour'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, id, digestOpaqueToken(token)])
      const publicEdit = 'https://forms.example.test/api/public/v1/edit/'
      const editPath = publicEdit + token
      expect((await app.fetch(new Request(publicEdit + createOpaqueToken()))).status).toBe(401)
      expect((await app.fetch(new Request(publicEdit + 'invalid'))).status).toBe(401)
      const open = await app.fetch(new Request(editPath))
      expect(open.status).toBe(200)
      expect(open.headers.get('cache-control')).toBe('no-store')
      expect(open.headers.get('referrer-policy')).toBe('no-referrer')
      const editable = await open.json()
      expect(editable).toMatchObject({ form: { versionId: oldVersion }, values: { original: 'After' }, lockedKeys: ['locked'], remoteValidators: [validatorId] })
      expect(editable).not.toHaveProperty('status')
      expect(editable).not.toHaveProperty('verified.email')
      const editTag = open.headers.get('etag') ?? expect.unreachable('Missing edit revision')
      const validate = (body: object, revision = editTag, url = editPath) => app.fetch(new Request(url + '/remote-validate', {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': revision }, body: JSON.stringify(body),
      }))
      const remote = { path: ['original'], validatorId, values: { original: '  Declined  ', locked: 'Untrusted' } }
      checked.length = 0
      expect((await validate(remote, editTag, publicEdit + createOpaqueToken())).status).toBe(401)
      expect((await validate(remote, tag)).status).toBe(409)
      expect((await validate({ ...remote, validatorId: `${plugin}/other` })).status).toBe(404)
      expect((await validate({ ...remote, path: ['disabled'] })).status).toBe(404)
      expect((await validate({ ...remote, path: ['locked'] })).status).toBe(404)
      expect((await validate({ ...remote, path: ['renamed'] })).status).toBe(404)
      expect((await validate({ ...remote, values: { original: '' } })).status).toBe(404)
      expect((await validate({ ...remote, params: { region: 'US' } })).status).toBe(422)
      expect(checked).toEqual([])
      const validation = await validate(remote)
      expect(validation.status).toBe(200)
      expect(validation.headers.get('cache-control')).toBe('no-store')
      expect(await validation.json()).toEqual({ status: 'done', valid: false, data: null })
      const originalActor = { kind: 'respondent', id: started.session.id }
      expect(checked).toEqual([{ candidate: 'Declined', actor: originalActor }])
      const save = (body: object, revision = editTag) => app.fetch(new Request(editPath, {
        method: 'PUT', headers: { 'content-type': 'application/json', 'if-match': revision }, body: JSON.stringify(body),
      }))
      expect((await save({ values: { original: null } })).status).toBe(422)
      expect((await save({ values: { original: 'Before' }, tags: ['unallowed metadata'] })).status).toBe(422)
      const declined = { values: { original: 'Declined', locked: 'Replace lock', secret: 'private respondent' } }
      expect((await save(declined)).status).toBe(422)
      expect(checked).toEqual([{ candidate: 'Declined', actor: originalActor }, { candidate: 'Declined', actor: originalActor }])
      // A competing save may hold the row lock while the second save validates.
      probeForWriteLock = false
      candidateEligible = true
      const submitted = await Promise.all([save(declined), save({ values: { ...declined.values, original: 'Two' } })])
      probeForWriteLock = true
      expect(submitted.map(item => item.status).sort()).toEqual([200, 409])
      expect(await (await read()).json()).toMatchObject({ values: { locked: 'Original lock', secret: 'private respondent' }, status: 'in_review' })
      expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'submission.updated' AND payload->'data'->>'by' = 'respondent'", [tenantId]))
        .toEqual([{ data: { by: 'respondent', changedKeys: ['original', 'secret'] } }])
      const [respondentEvent] = await pool.query(`SELECT actor, data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2
        AND type = 'edited' AND actor->>'type' = 'respondent'`, [tenantId, id])
      expect(respondentEvent).toMatchObject({ actor: { type: 'respondent', id: started.session.id }, data: {
        changes: [expect.objectContaining({ key: 'original' }), { key: 'secret', from: '[REDACTED]', to: '[REDACTED]' }],
      } })
      await pool.query(`UPDATE core.submissions SET edit_token_expires_at = now() - interval '1 second'
        WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
      expect((await app.fetch(new Request(editPath))).status).toBe(401)
      expect((await save({ values: { original: 'Expired' } })).status).toBe(401)
      expect((await validate(remote)).status).toBe(401)
      const persisted = () => pool.query('SELECT values, encrypted_values, key_version FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      const [sealed] = await persisted()
      if (!sealed) expect.unreachable('Expected the sealed response')
      expect(sealed).toMatchObject({ values: { locked: 'Original lock' }, key_version: 1 })
      expect(sealed.encrypted_values).toBeInstanceOf(Uint8Array)
      const sealedContext = await readContext()
      expect(sealedContext.status).toBe(200)
      expect(await sealedContext.json()).toMatchObject({ values: { secret: 'private respondent' } })
      const sealedTag = sealedContext.headers.get('etag') ?? expect.unreachable('Expected sealed response revision')
      await changeSensitivePermission(false)
      const sibling = newId('ws')
      const sensitiveGrant = newId('wsg')
      await pool.query(`INSERT INTO core.workspaces (id, tenant_id, name) VALUES ($1,$2,'Separate workspace')`, [sibling, tenantId])
      await pool.query(`INSERT INTO core.workspace_grants (id, tenant_id, workspace_id, principal_type, principal_id, permissions)
        VALUES ($1,$2,$3,'role',$4,ARRAY['submissions:read_sensitive'])`, [sensitiveGrant, tenantId, sibling, roleId])
      const sealedChoices = () => app.fetch(new Request(path + '/edit-options', {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': sealedTag, cookie, 'x-wf-csrf': csrfToken },
        body: JSON.stringify({ path: ['original'], q: '', values: {} }),
      }))
      const verifyMasked = async (limit?: number, candidate = 'forbidden') => {
        const detail = await read(limit)
        const content = await detail.text()
        expect(detail.status).toBe(200)
        expect(JSON.parse(content)).toMatchObject({ sensitiveValuesHidden: true, values: { locked: 'Original lock' } })
        expect(content).not.toContain('private respondent')
        for (const result of await Promise.all([readContext(), sealedChoices(), patch(sealedTag, { original: candidate, secret: candidate })])) {
          expect(result.status).toBe(403)
          expect(await result.text()).not.toContain('private respondent')
        }
      }
      await verifyMasked()
      await pool.query(`UPDATE core.workspace_grants g SET workspace_id = f.workspace_id FROM core.forms f
        WHERE g.tenant_id = $1 AND g.id = $2 AND f.tenant_id = g.tenant_id AND f.id = $3`, [tenantId, sensitiveGrant, formId])
      const authorized = await readContext()
      expect(authorized.status).toBe(200)
      expect(await authorized.json()).toMatchObject({ values: { secret: 'private respondent' } })
      await pool.query(`UPDATE core.workspace_grants SET workspace_id = $3 WHERE tenant_id = $1 AND id = $2`, [tenantId, sensitiveGrant, sibling])
      await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 30 }), fc.string({ minLength: 1, maxLength: 120 }),
        (limit, candidate) => verifyMasked(limit, candidate)),
        { numRuns: 20, seed: 706 })
      const tagged = await app.fetch(new Request(path, {
        method: 'PATCH', headers: { 'content-type': 'application/json', 'if-match': sealedTag, cookie, 'x-wf-csrf': csrfToken },
        body: JSON.stringify({ tags: ['sealed'] }),
      }))
      expect(tagged.status).toBe(200)
      expect(await persisted()).toEqual([{ values: sealed.values, encrypted_values: sealed.encrypted_values, key_version: 1 }])
      await changeSensitivePermission(true)
      expect((await patch(tagged.headers.get('etag') ?? expect.unreachable('Expected metadata revision'), { secret: 'sealed edit' })).status).toBe(200)
      expect(await (await read()).json()).toMatchObject({ values: { secret: 'sealed edit' } })
      const [sealedEdit] = await persisted()
      expect(sealedEdit).toMatchObject({ values: sealed.values, key_version: 1 })
      expect(sealedEdit?.values).not.toHaveProperty('secret')
      expect(sealedEdit?.encrypted_values).not.toEqual(sealed.encrypted_values)
      const sensitiveReads = () => pool.query(`SELECT actor, data FROM core.audit_log WHERE tenant_id = $1 AND subject_id = $2
        AND action = 'submission.sensitive_read' AND actor->>'type' = 'respondent' ORDER BY seq`, [tenantId, id])
      const earlierReads = await sensitiveReads()
      expect((await app.fetch(new Request(editPath))).status).toBe(401)
      await expect(sensitiveReads()).resolves.toEqual(earlierReads)
      await pool.query(`UPDATE core.submissions SET edit_token_expires_at = now() + interval '1 hour' WHERE tenant_id = $1 AND id = $2`, [tenantId, id])
      expect((await app.fetch(new Request(publicEdit + createOpaqueToken()))).status).toBe(401)
      const protectedEdit = await app.fetch(new Request(editPath))
      expect(protectedEdit.status).toBe(200)
      expect(await protectedEdit.json()).toMatchObject({ values: { secret: 'sealed edit' } })
      expect((await save({ values: { secret: 'stale protected attempt' } })).status).toBe(409)
      const revised = protectedEdit.headers.get('etag') ?? expect.unreachable('Expected protected edit revision')
      expect((await save({ values: { secret: 'sealed respondent edit' } }, revised)).status).toBe(200)
      const [sealedRespondent] = await persisted()
      expect(sealedRespondent).toMatchObject({ values: sealed.values, key_version: 1 })
      expect(sealedRespondent?.encrypted_values).not.toEqual(sealedEdit?.encrypted_values)
      expect(await (await read()).json()).toMatchObject({ values: { secret: 'sealed respondent edit' } })
      expect((await sensitiveReads()).slice(earlierReads.length)).toEqual(Array.from({ length: 3 }, () => ({ actor: { type: 'respondent', id: started.session.id }, data: {} })))
      const [timeline] = await pool.query(`SELECT data FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2
        AND actor->>'type' = 'respondent' AND type = 'edited' ORDER BY created_at DESC LIMIT 1`, [tenantId, id])
      expect(timeline?.data).toEqual({ changes: [{ key: 'secret', from: '[REDACTED]', to: '[REDACTED]' }] })
    } finally { await realKernel.stop() }
  })
})
