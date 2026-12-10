import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { createRateLimiter, createWrongformKernel, digestOpaqueToken, emptySchema, newId, ResponseKeyRing, runCoreMigrations, SecretKeyRing, TenantResponseKeyStore } from '@wrongform/kernel'
import {
  createHttpApp, createRespondentDraftRoute, createRespondentReadRoute, createRespondentResumeRoutes, createRespondentVerificationRoutes,
  identifyAccessLink, startRespondentSession,
} from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers a single-use resume link and rotates the bearer on the original published draft', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 132)
    const { database, tenantId, formId, cookie } = await seedRealtimeForm(pool, masterKey)
    const draftKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const [older, newer] = [newId('fv'), newId('fv')] as const
    const base = emptySchema('tr')
    const field = { id: newId('nd'), key: 'request', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, layout: { span: 12 }, sensitive: true }
    const original = {
      ...base, nodes: { [field.id]: field }, pages: base.pages.map(page => ({ ...page, children: [field.id] })),
      settings: { ...base.settings, saveAndResume: { enabled: true, emailLink: true, ttlDays: 2 } },
    }
    const pageId = original.pages[0]?.id ?? expect.unreachable('Missing draft page')
    await pool.query(`
      INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$3,$4,1,$5::jsonb,'older','{}',0,'test'), ($2,$3,$4,2,$6::jsonb,'newer','{}',0,'test')
    `, [older, newer, tenantId, formId, original, base])
    const scriptId = newId('tsc')
    const source = 'export default () => "Original published function"'
    const sourceHash = createHash('sha256').update(source).digest('hex')
    await pool.query(`
      INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
      SELECT $1, tenant_id, 'function', 'original_label', created_by FROM core.forms WHERE tenant_id = $2 AND id = $3
    `, [scriptId, tenantId, formId])
    await pool.query(`
      INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, 1, $3, $4, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    `, [tenantId, scriptId, source, sourceHash])
    await pool.query('UPDATE core.form_versions SET script_lock = $3::jsonb WHERE tenant_id = $1 AND id = $2',
      [tenantId, older, { 'tenant.original_label': { id: scriptId, version: 1, sourceHash } }])
    const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, version])
    const location = await identifyAccessLink(database, { tenantSlug: 'realtime-test', slug: 'realtime-form' }) ?? expect.unreachable('Missing public link')
    async function issue(expectedVersionId: string) {
      await publish(expectedVersionId)
      const result = await startRespondentSession({ database, location, expectedVersionId, now: new Date(), requestedLocale: null, acceptLanguage: null })
      return result.kind === 'started' ? result : expect.unreachable('Expected respondent session')
    }
    const started = await issue(older)
    const disabled = await issue(newer)

    const received: { readonly to: unknown; readonly locale: string | undefined; readonly template: string; readonly url: URL }[] = []
    let ready = true
    let deliveryFails = false
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} },
      platformNotify: { async send(message) {
        const { url } = v.object({ url: v.string() }).parse(message.data)
        received.push({ to: message.to, locale: message.locale, template: message.template, url: new URL(url) })
        if (deliveryFails) throw new Error('Unpublished SMTP details')
        return { providerId: 'message' }
      } },
    })
    try {
      const notify = kernel.platformNotify ?? expect.unreachable('Missing notification channel')
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: createRateLimiter(database, { secret: Buffer.alloc(32, 133) }),
        routes: [createRespondentReadRoute({ database, kernel, draftKeys }), createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys }),
          ...createRespondentResumeRoutes({ database, kernel, publicUrl: 'https://forms.example.test', draftKeys, delivery: { notify, ready: async () => ready } })],
      })
      const root = 'https://unrelated.example.test/api/public/v1/sessions/'
      function request(path: string, method: string, body?: object, bearer?: string) {
        return app.fetch(new Request(root + path, { method, headers: {
          'Content-Type': 'application/json', cookie, ...(bearer && { Authorization: 'Bearer ' + bearer }),
        }, ...(body && { body: JSON.stringify(body) }) }))
      }
      const email = 'resume@example.test'
      const send = (id: string, bearer?: string) => request(id + '/resume-link', 'POST', { email }, bearer)
      const redeem = (token: string) => request('resume', 'POST', { token })
      const refresh = (locator: string) => request('resume/refresh', 'POST', { locator })
      const stored = () => pool.query('SELECT resume_token_hash, token_hash FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2',
        [tenantId, started.session.id])
      const tokenAt = (offset: number) => received[offset]?.url.hash.slice(1) || expect.unreachable('Missing resume proof')
      const id = started.session.id
      expect((await send(id)).status).toBe(401)
      expect((await send(disabled.session.id, disabled.token)).status).toBe(422)
      expect((await send(id, started.token)).status).toBe(409)
      expect(received).toHaveLength(0)
      const draft = { pageId, values: { request: 'Saved answer' } }
      expect((await request(id + '/draft', 'PUT', draft, started.token)).status).toBe(204)
      expect(await pool.query('SELECT values, key_version FROM core.respondent_drafts WHERE tenant_id = $1 AND session_id = $2', [tenantId, id]))
        .toEqual([{ values: {}, key_version: 1 }])
      ready = false
      expect((await send(id, started.token)).status).toBe(503)
      expect(await stored()).toEqual([{ resume_token_hash: null, token_hash: digestOpaqueToken(started.token) }])
      ready = true
      const sent = await send(id, started.token)
      expect(sent.status).toBe(204)
      expect(sent.headers.get('cache-control')).toBe('no-store')
      expect(received[0]).toMatchObject({ to: email, locale: 'tr', template: 'form-resume', url: new URL('https://forms.example.test/r/review#' + tokenAt(0)) })
      expect(await stored()).toEqual([{ resume_token_hash: digestOpaqueToken(tokenAt(0)), token_hash: digestOpaqueToken(started.token) }])
      const [locator] = tokenAt(0).split('.')
      if (!locator) expect.unreachable('Expected the recovery locator')
      const [authorization] = await pool.query(`
        SELECT extract(epoch FROM resume_expires_at - clock_timestamp())::float8 AS remaining,
          resume_recipient_ciphertext IS NOT NULL AS encrypted
        FROM core.respondent_sessions WHERE tenant_id = $1 AND id = $2
      `, [tenantId, id])
      expect(authorization?.remaining).toBeGreaterThan(580)
      expect(authorization?.remaining).toBeLessThanOrEqual(600)
      expect(authorization?.encrypted).toBe(true)
      const rollback = new Error('Restore the fixture session')
      await expect(pool.transaction(async tx => {
        const [closed] = await tx.query(`
          UPDATE core.respondent_sessions
          SET expires_at = GREATEST(clock_timestamp(), started_at + interval '1 microsecond')
          WHERE tenant_id = $1 AND id = $2
          RETURNING resume_token_hash, resume_locator_hash, resume_expires_at, resume_recipient_ciphertext, resume_key_version
        `, [tenantId, id])
        expect(closed).toEqual({ resume_token_hash: null, resume_locator_hash: null, resume_expires_at: null,
          resume_recipient_ciphertext: null, resume_key_version: null })
        throw rollback
      })).rejects.toBe(rollback)
      expect((await redeem(locator)).status).toBe(401)
      expect((await refresh(locator)).status).toBe(204)
      expect(received).toHaveLength(1)
      await pool.query(`
        UPDATE core.respondent_sessions SET resume_expires_at = clock_timestamp() - interval '1 second'
        WHERE tenant_id = $1 AND id = $2
      `, [tenantId, id])
      expect((await redeem(tokenAt(0))).status).toBe(401)
      expect((await request(id, 'GET', undefined, started.token)).status).toBe(200)
      const renewals = await Promise.all([refresh(locator), refresh(locator)])
      expect(renewals.map(response => response.status)).toEqual([204, 204])
      expect(received).toHaveLength(2)
      expect(received[1]?.to).toBe(email)
      const token = tokenAt(1)
      expect(token.split('.')[0]).toBe(locator)
      expect(token).not.toBe(tokenAt(0))
      expect((await redeem(tokenAt(0))).status).toBe(401)

      await pool.query("UPDATE core.access_links SET status = 'paused' WHERE tenant_id = $1 AND id = $2", [tenantId, location.linkId])
      expect((await redeem(token)).status).toBe(410)
      await pool.query("UPDATE core.access_links SET status = 'active' WHERE tenant_id = $1 AND id = $2", [tenantId, location.linkId])
      const replies = await Promise.all([redeem(token), redeem(token)])
      expect(replies.map(response => response.status).sort()).toEqual([200, 401])
      const redeemed = replies.find(response => response.ok) ?? expect.unreachable('Resume exchange failed')
      expect(redeemed.headers.get('cache-control')).toBe('no-store')
      expect(redeemed.headers.get('set-cookie')).toBeNull()
      const bootstrap = v.object({ sessionToken: v.string(), bootstrap: v.unknown() }).parse(await redeemed.json())
      expect(bootstrap.sessionToken).not.toBe(started.token)
      expect(bootstrap.bootstrap).toMatchObject({ session: { id, locale: 'tr', nowAnchor: started.session.nowAnchor.toISOString(),
        expiresAt: started.session.expiresAt.toISOString() }, form: { id: formId, versionId: older, version: 1 }, draft, verified: {},
        registry: { tenantScripts: [{ name: 'original_label', source }] } })
      expect(await stored()).toEqual([{ resume_token_hash: null, token_hash: digestOpaqueToken(bootstrap.sessionToken) }])
      expect((await request(id, 'GET', undefined, started.token)).status).toBe(401)
      expect((await request(id, 'GET', undefined, bootstrap.sessionToken)).status).toBe(200)

      deliveryFails = true
      const failed = await send(id, bootstrap.sessionToken)
      expect(failed.status).toBe(503)
      expect(await failed.text()).not.toContain('Unpublished SMTP details')
      expect(await stored()).toEqual([{ resume_token_hash: null, token_hash: digestOpaqueToken(bootstrap.sessionToken) }])
      expect((await redeem(tokenAt(2))).status).toBe(401)
      expect((await send(id, bootstrap.sessionToken)).status).toBe(429)
      expect(received).toHaveLength(3)
    } finally { await kernel.stop() }
  })
}, 30_000)

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('separates respondent verification and continuation proofs across two organizations', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 196)
    const publicUrl = 'https://forms.example.test'
    const { database, tenantId, formId, cookie } = await seedRealtimeForm(pool, masterKey)
    const foreignId = newId('tnt')
    const foreignWorkspace = newId('ws')
    const foreignForm = newId('frm')
    await pool.query(`INSERT INTO core.tenants (id,slug,name,plan_id,status)
      SELECT $2,'foreign-contact','Foreign contact',plan_id,'active' FROM core.tenants WHERE id = $1`, [tenantId, foreignId])
    await pool.query("INSERT INTO core.workspaces (id,tenant_id,name) VALUES ($1,$2,'Foreign workspace')", [foreignWorkspace, foreignId])
    await pool.query(`INSERT INTO core.forms (id,tenant_id,workspace_id,slug,title,status,draft_schema,created_by)
      SELECT $3,$4,$5,'intake','Foreign intake','draft',draft_schema,created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`,
    [tenantId, formId, foreignForm, foreignId, foreignWorkspace])
    const draftKeys = new TenantResponseKeyStore(new ResponseKeyRing(1, [{ version: 1, key: masterKey }]))
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const destinationCode = v.object({ code: v.string().regex(/^\d{6}$/u) })
    const resumeLinks = new Map<string, URL[]>()
    const codes = new Map<string, string>()
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} },
      platformNotify: { async send({ to, data }) {
        const recipient = v.string().parse(to)
        const { url } = v.object({ url: v.string() }).parse(data)
        const links = resumeLinks.get(recipient) ?? []
        links.push(new URL(url))
        resumeLinks.set(recipient, links)
        return { providerId: 'local-resume' }
      } },
    })
    try {
      const notify = kernel.platformNotify ?? expect.unreachable('Expected the local resume delivery')
      const delivery = { ready: async () => true, notify: { async send({ to, data }: { to: unknown; data: unknown }) {
        codes.set(v.string().parse(to), destinationCode.parse(data).code)
        return { providerId: 'local-verification' }
      } } }
      const app = createHttpApp({
        version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate() { throw new Error('Public forms must not use a management session') } },
        rateLimiter: createRateLimiter(database, { secret: masterKey }),
        routes: [createRespondentReadRoute({ database, kernel, draftKeys }), createRespondentDraftRoute({ database, requests: kernel.requests, draftKeys }),
          ...createRespondentResumeRoutes({ database, kernel, publicUrl, draftKeys, delivery: { notify, ready: async () => true } }),
          ...createRespondentVerificationRoutes({ database, requests: kernel.requests, secretKeys, masterKey, contactKeys: draftKeys,
            delivery: { email: delivery, phone: delivery } })],
      })
      async function send(path: string, method: string, status: number, body?: object, bearer?: string) {
        const response = await app.fetch(new Request(publicUrl + '/api/public/v1/sessions/' + path, { method,
          headers: { cookie, ...(bearer && { Authorization: 'Bearer ' + bearer }), ...(body && { 'Content-Type': 'application/json' }) },
          ...(body && { body: JSON.stringify(body) }),
        }))
        const code = response.status === status ? '' : v.object({ code: v.string() }).safeParse(await response.json()).data?.code
        expect(response.status, `${method} ${path} ${code ?? ''}`).toBe(status)
        return response
      }
      async function seed(scope: { tenantId: string; formId: string; tenantSlug: string; slug: string; email: string; phone: string; marker: string }) {
        const base = emptySchema('en')
        const nodes = [{ key: 'answer', type: 'text', sensitive: true }, { key: 'email', type: 'email' }, { key: 'phone', type: 'phone' }]
          .map(({ type, ...node }) => ({ ...node, id: newId('nd'), kind: 'field', type: 'core-fields/' + type, typeVersion: 1, props: {}, layout: { span: 12 } }))
        const schema = { ...base, nodes: Object.fromEntries(nodes.map(node => [node.id, node])),
          pages: base.pages.map(page => ({ ...page, children: nodes.map(node => node.id) })),
          settings: { ...base.settings, saveAndResume: { enabled: true, emailLink: true, ttlDays: 2 },
            verification: { email: { nodeKey: 'email', requiredBeforeSubmit: false }, phone: { nodeKey: 'phone', requiredBeforeSubmit: false } } },
        }
        const original = newId('fv')
        const newer = newId('fv')
        await pool.query(`INSERT INTO core.form_versions (id,tenant_id,form_id,version,schema,schema_hash,plugin_lock,draft_rev,published_by)
          VALUES ($1,$3,$4,1,$5,'original','{}',0,'fixture'),($2,$3,$4,2,$6,'new','{}',0,'fixture')`,
        [original, newer, scope.tenantId, scope.formId, schema, base])
        const publish = (version: string) => pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2",
          [scope.tenantId, scope.formId, version])
        await publish(original)
        const location = await identifyAccessLink(database, { tenantSlug: scope.tenantSlug, slug: scope.slug }) ?? expect.unreachable('Expected a published link')
        async function issue() {
          const result = await startRespondentSession({ database, location, expectedVersionId: original, now: new Date(), requestedLocale: null, acceptLanguage: null })
          if (result.kind !== 'started') return expect.unreachable('Expected a respondent session')
          return { id: result.session.id, token: result.token }
        }
        const primary = await issue()
        const separate = await issue()
        await publish(newer)
        return { ...scope, original, primary, separate }
      }

      const north = await seed({ tenantId, formId, tenantSlug: 'realtime-test', slug: 'realtime-form',
        email: 'north@example.test', phone: '+12025550146', marker: 'Northern draft' })
      const south = await seed({ tenantId: foreignId, formId: foreignForm, tenantSlug: 'foreign-contact', slug: 'intake',
        email: 'south@example.test', phone: '+12025550147', marker: 'Southern draft' })
      for (const [current, foreign] of [[north, south], [south, north]] as const) {
        const { primary, separate, email, phone, marker } = current
        await send(primary.id + '/draft', 'PUT', 204, { pageId: null, values: { answer: marker } }, primary.token)
        for (const [channel, value] of [['email', email], ['phone', phone]] as const) {
          const path = `/verify/${channel}`
          await send(primary.id + path + '/start', 'POST', 401, { value }, foreign.primary.token)
          expect(codes.has(value)).toBe(false)
          await send(primary.id + path + '/start', 'POST', 204, { value }, primary.token)
          const code = codes.get(value) ?? expect.unreachable('Expected the delivered code')
          await send(primary.id + path + '/check', 'POST', 401, { code }, foreign.primary.token)
          await send(separate.id + path + '/check', 'POST', 422, { code }, separate.token)
          await send(foreign.separate.id + path + '/check', 'POST', 422, { code }, foreign.separate.token)
          const confirmed = await send(primary.id + path + '/check', 'POST', 200, { code }, primary.token)
          expect(await confirmed.json()).toMatchObject({ fieldKey: channel, value, verified: { [channel]: value } })
          await send(primary.id + path + '/check', 'POST', 409, { code }, primary.token)
        }
        await send(primary.id + '/resume-link', 'POST', 401, { email }, foreign.primary.token)
        expect(resumeLinks.has(email)).toBe(false)
        await send(primary.id + '/resume-link', 'POST', 204, { email }, primary.token)
        expect(resumeLinks.get(email)).toHaveLength(1)
      }

      function proofFor(email: string, index = 0) {
        const link = resumeLinks.get(email)?.[index] ?? expect.unreachable('Expected the continuation delivery')
        expect(link.origin + link.pathname).toBe(publicUrl + '/r/review')
        expect(link.search).toBe('')
        return link.hash.slice(1)
      }
      const expired = proofFor(north.email)
      const locator = expired.split('.')[0] ?? expect.unreachable('Expected an opaque locator')
      await pool.query("UPDATE core.respondent_sessions SET resume_expires_at = clock_timestamp() - interval '1 second' WHERE tenant_id = $1 AND id = $2",
        [north.tenantId, north.primary.id])
      await send('resume', 'POST', 401, { token: expired })
      const renewed = await send('resume/refresh', 'POST', 204, { locator }, south.primary.token)
      expect(await renewed.text()).toBe('')
      expect(resumeLinks.get(north.email)).toHaveLength(2)
      expect(resumeLinks.get(south.email)).toHaveLength(1)
      await send(south.primary.id, 'GET', 200, undefined, south.primary.token)
      for (const [current, index] of [[north, 1], [south, 0]] as const) {
        const authorization = proofFor(current.email, index)
        const resumed = await send('resume', 'POST', 200, { token: authorization })
        const result = v.object({ sessionToken: v.string(), bootstrap: v.unknown() }).parse(await resumed.json())
        expect(result.bootstrap).toMatchObject({ form: { id: current.formId, versionId: current.original },
          session: { id: current.primary.id }, draft: { values: { answer: current.marker, email: current.email, phone: current.phone } } })
        await send('resume', 'POST', 401, { token: authorization })
        await send(current.primary.id, 'GET', 401, undefined, current.primary.token)
        await send(current.primary.id, 'GET', 200, undefined, result.sessionToken)
        await send(current.separate.id, 'GET', 200, undefined, current.separate.token)
      }
    } finally { await kernel.stop() }
  })
})
