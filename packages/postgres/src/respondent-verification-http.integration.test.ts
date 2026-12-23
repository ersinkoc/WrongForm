import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, emptySchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import {
  createHttpApp, createProtectedResponseValues, createRespondentDraftRoute, createRespondentEditRoutes, createRespondentReadRoute,
  createRespondentSubmitRoute, createRespondentVerificationRoutes, createSessionAuthenticator, createSubmissionEditContextRoute, identifyAccessLink, startRespondentSession,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'
import { readPlainPostgresDump } from './test-postgres-dump.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1').each([false, true])(
  'verifies either contact channel once and preserves the verified answer (sensitive email %s)', { timeout: 30_000 }, async (sensitive) => {
  await withTestDatabase(async ({ pool, url }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 135)
    const contactKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const { database, tenantId, formId, cookie, roleId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const base = emptySchema('tr')
    const nodes = ['email', 'phone'].map(channel => ({
      id: newId('nd'), key: 'contact_' + channel, kind: 'field', type: 'core-fields/' + channel, typeVersion: 1, props: {}, layout: { span: 12 },
      ...(channel === 'email' && sensitive && { sensitive: true }),
    }))
    const schema = {
      ...base, nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
      submit: { ...base.submit, editWindowHours: 2, confirmation: { ...base.submit.confirmation, showEditLink: true } },
      pages: base.pages.map(page => ({ ...page, children: nodes.map(node => node.id) })),
      settings: { ...base.settings, saveAndResume: { enabled: true, emailLink: false, ttlDays: 2 },
        antiAbuse: { ...base.settings.antiAbuse, honeypot: false },
        verification: { email: { nodeKey: 'contact_email', requiredBeforeSubmit: true }, phone: { nodeKey: 'contact_phone', requiredBeforeSubmit: true } } },
    }
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture','{"core-fields":"1.0.0"}',0,'test')
    `, [versionId, tenantId, formId, schema])
    await pool.query(`INSERT INTO core.plugin_installations (plugin_id, version, trust, manifest, status, candidate_digest)
      VALUES ('core-fields','1.0.0','core','{}','installed','verification-fixture')`)
    await pool.query("INSERT INTO core.tenant_plugins (tenant_id,plugin_id,enabled) VALUES ($1,'core-fields',true)", [tenantId])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing link')
    const phone = '+12025550146'
    await pool.query(`
      UPDATE core.access_links SET prefill = $3::jsonb, locked_keys = ARRAY['contact_phone']
      WHERE tenant_id = $1 AND id = $2
    `, [tenantId, location.linkId, { contact_phone: phone }])
    async function issue() {
      const result = await startRespondentSession({ database, location, expectedVersionId: versionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected an open form')
    }
    const respondent = await issue()
    const exhausted = await issue()
    const expired = await issue()
    const received: { channel: string; to: unknown; code: string }[] = []
    let phoneReady = false
    let deliveryFails = false
    const notify = (channel: string) => ({
      ready: async () => channel === 'email' || phoneReady,
      notify: { async send({ to, data }: { to: unknown; data: unknown }) {
        received.push({ channel, to, code: v.object({ code: v.string().regex(/^\d{6}$/u) }).parse(data).code })
        if (deliveryFails) throw new Error('Private provider error')
        return {}
      } },
    })
    const baseKernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
    const kernel = { ...baseKernel, isCurrentPlugin: (id: string, candidate: string | null) => id === 'core-fields' && candidate === 'verification-fixture' }
    const protection = createProtectedResponseValues(contactKeys)
    try {
      for (const name of ['email', 'phone']) {
        const field = { kind: 'field', name, version: 1, propsSchema: v.strictObject({}), valueSchema: () => v.string(), exprType: 'string' }
        kernel.registries.fields.registerForReload('core-fields', field)
      }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createRespondentReadRoute({ database, kernel, draftKeys: contactKeys }), createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys: contactKeys }),
          createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl: new URL('https://forms.example.test'), protection, contactKeys }),
          ...createRespondentEditRoutes(database, kernel, undefined, undefined, protection),
          ...createRespondentVerificationRoutes({ database, requests: kernel.requests, secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]),
            masterKey, contactKeys, delivery: { email: notify('email'), phone: notify('phone') } })],
      })
      const root = 'https://forms.example.test/api/public/v1/sessions/'
      function request(session: typeof respondent, method: string, suffix: string, body?: object, bearer = session.token) {
        return app.fetch(new Request(root + session.session.id + suffix, { method, headers: {
          'Content-Type': 'application/json', cookie, ...(bearer && { Authorization: 'Bearer ' + bearer }),
        }, ...(body && { body: JSON.stringify(body) }) }))
      }
      const start = (session: typeof respondent, channel: string, value: string) => request(session, 'POST', '/verify/' + channel + '/start', { value })
      const check = (session: typeof respondent, channel: string, code: string) => request(session, 'POST', '/verify/' + channel + '/check', { code })
      const lastCode = () => received.at(-1)?.code ?? expect.unreachable('Missing delivered code')
      const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')
      const email = 'Reply@example.test'
      expect((await request(respondent, 'POST', '/verify/email/start', { value: email }, '')).status).toBe(401)
      expect((await start(respondent, 'phone', phone)).status).toBe(503)
      phoneReady = true
      expect((await start(respondent, 'phone', '+12025550147')).status).toBe(422)
      expect(received).toHaveLength(0)
      expect((await request(respondent, 'PUT', '/draft', { pageId: null, values: { contact_email: 'previous@example.test' } })).status).toBe(204)
      expect((await start(respondent, 'email', email)).status).toBe(204)
      const previousCode = lastCode()
      expect((await start(respondent, 'email', email)).status).toBe(204)
      const code = lastCode()
      expect(code).not.toBe(previousCode)
      expect((await check(respondent, 'email', previousCode)).status).toBe(422)
      expect(received.at(-1)).toMatchObject({ channel: 'email', to: email })
      const [stored] = await pool.query(
        'SELECT code_hash, recipient_ciphertext FROM core.respondent_verifications WHERE tenant_id = $1 AND session_id = $2 AND channel = $3',
        [tenantId, respondent.session.id, 'email'],
      )
      const { code_hash, recipient_ciphertext } = v.object({
        code_hash: v.string(), recipient_ciphertext: v.custom<Uint8Array>(value => value instanceof Uint8Array),
      }).parse(stored)
      expect(code_hash).toMatch(/^[a-f0-9]{64}$/u)
      expect(code_hash).not.toBe(code)
      expect(Buffer.from(recipient_ciphertext).includes(Buffer.from(email))).toBe(false)
      expect((await check(exhausted, 'email', code)).status).toBe(422)
      const replies = await Promise.all([check(respondent, 'email', code), check(respondent, 'email', code)])
      expect(replies.map(response => response.status).sort()).toEqual([200, 409])
      expect(await replies.find(response => response.ok)?.json()).toEqual({ fieldKey: 'contact_email', value: email, verified: { email } })
      expect((await start(respondent, 'phone', phone)).status).toBe(204)
      const confirmed = await check(respondent, 'phone', lastCode())
      expect(confirmed.status).toBe(200)
      expect(await confirmed.json()).toEqual({ fieldKey: 'contact_phone', value: phone, verified: { email, phone } })
      const read = async () => (await request(respondent, 'GET', '')).json()
      expect(await read()).toMatchObject({ verified: { email, phone }, lockedKeys: ['contact_phone', 'contact_email'],
        draft: { values: { contact_email: email, contact_phone: phone } } })
      expect((await request(respondent, 'PUT', '/draft', { pageId: null, values: { contact_email: 'different@example.test', contact_phone: 'different' } })).status).toBe(204)
      expect(await read()).toMatchObject({ draft: { values: { contact_email: email, contact_phone: phone } } })
      const [verifiedRow] = await pool.query('SELECT verified FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2', [tenantId, respondent.session.id])
      if (sensitive) {
        expect(verifiedRow?.verified).toMatchObject({ email: { keyVersion: 1, ciphertext: expect.any(String) }, phone })
        expect(JSON.stringify(verifiedRow)).not.toContain(email)
        const submitted = await request(respondent, 'POST', '/submit', { values: {}, visitedPages: [], clientDurationMs: 1 })
        expect(submitted.status, await submitted.clone().text()).toBe(200)
        const { submissionId, editToken } = v.object({ submissionId: v.string(), editToken: v.string() }).parse(await submitted.json())
        expect(await pool.query('SELECT respondent_email FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, submissionId]))
          .toEqual([{ respondent_email: null }])
        const editable = await app.fetch(new Request('https://forms.example.test/api/public/v1/response-edit', { headers: { Authorization: 'Bearer ' + editToken } }))
        expect(editable.status, await editable.clone().text()).toBe(200)
        expect(await editable.json()).toMatchObject({ values: { contact_email: email, contact_phone: phone }, verified: { email, phone },
          lockedKeys: expect.arrayContaining(['contact_email', 'contact_phone']) })
        const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
        const sessions = createIdentitySessions(database, { masterKey })
        const admin = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
          routes: [createSubmissionEditContextRoute(kernel, protection)],
        })
        const managedEdit = () => admin.fetch(new Request('https://forms.example.test/api/v1/submissions/' + submissionId + '/edit-context', { headers: { cookie } }))
        await pool.query("UPDATE core.roles SET permissions = ARRAY['submissions:read','submissions:edit'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const deniedEdit = await managedEdit()
        expect(deniedEdit.status).toBe(403)
        expect(await deniedEdit.text()).not.toContain(email)
        await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'submissions:read_sensitive') WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
        const allowed = await managedEdit()
        expect(allowed.status, await allowed.clone().text()).toBe(200)
        expect(await allowed.json()).toMatchObject({ verified: { email, phone } })
        if (process.env.WRONGFORM_PGDUMP_TESTS === '1') {
          const dump = await readPlainPostgresDump(url)
          expect(dump).toContain(respondent.session.id)
          expect(dump.includes(email)).toBe(false)
        }
        const stranger = await issue()
        await pool.query('UPDATE core.respondent_sessions SET verified = $3::jsonb WHERE tenant_id = $1 AND id = $2',
          [tenantId, stranger.session.id, verifiedRow?.verified as Readonly<Record<string, unknown>>])
        const denied = await request(stranger, 'GET', '')
        expect(denied.ok).toBe(false)
        expect(await denied.text()).not.toContain(email)
      } else {
        expect(verifiedRow?.verified).toEqual({ email, phone })
      }

      expect((await start(exhausted, 'email', email)).status).toBe(204)
      for (let attempt = 0; attempt < 4; attempt++) expect((await check(exhausted, 'email', wrong(lastCode()))).status).toBe(422)
      expect((await start(exhausted, 'phone', phone)).status).toBe(204)
      const phoneCode = lastCode()
      expect((await check(exhausted, 'phone', wrong(phoneCode))).status).toBe(422)
      const noAttempts = await check(exhausted, 'phone', phoneCode)
      expect(noAttempts.status).toBe(429)
      expect(await noAttempts.json()).toMatchObject({ code: 'respondent.verification_attempts_exhausted' })
      expect((await start(exhausted, 'email', email)).status).toBe(429)

      deliveryFails = true
      const failed = await start(expired, 'email', email)
      expect(failed.status).toBe(503)
      expect(await failed.text()).not.toContain('Private provider error')
      expect((await check(expired, 'email', lastCode())).status).toBe(422)
      deliveryFails = false
      expect((await start(expired, 'email', email)).status).toBe(204)
      await pool.query(`
        UPDATE core.respondent_verifications SET issued_at = statement_timestamp() - interval '11 minutes', expires_at = statement_timestamp() - interval '1 minute'
        WHERE tenant_id = $1 AND session_id = $2
      `, [tenantId, expired.session.id])
      expect((await check(expired, 'email', lastCode())).status).toBe(422)
      expect((await start(expired, 'email', email)).status).toBe(204)
      expect((await start(expired, 'email', email)).status).toBe(429)
    } finally { await kernel.stop() }
  })
})
