import { createIdentitySessions, createWrongformKernel, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPrivacyRequestRoutes, createSessionAuthenticator, sessionCookies } from '@wrongform/server'
import { privacyRequestPageSchema, privacyRequestSchema } from '@wrongform/builder-core'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('records privacy requests with tenant-scoped secrets and paginated history', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 113)
    const secretKeys = new SecretKeyRing(1, [{ version: 1, key: masterKey }])
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], secretKeys, hookLogger: { warn() {}, error() {} } })
    try {
      const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Expected authorization')
      const secrets = kernel.secrets ?? expect.unreachable('Expected secret store')
      const sessions = createIdentitySessions(database, { masterKey })
      const app = createHttpApp({ version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
        security: { requests: kernel.requests, authenticate: createSessionAuthenticator({ sessions, resolvePermissions }) },
        routes: createPrivacyRequestRoutes(kernel, masterKey, secrets) })
      const path = 'https://forms.example.test/api/v1/gdpr-requests'
      const body = { kind: 'export', email: '  SUBJECT@Example.test ' }
      const send = (input: object = body, key = 'intake', auth = { cookie, csrfToken }) => app.fetch(new Request(path, { method: 'POST',
        headers: { cookie: auth.cookie, 'x-wf-csrf': auth.csrfToken, 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(input) }))
      const list = (suffix = '', auth = cookie) => app.fetch(new Request(path + suffix, { headers: { cookie: auth } }))
      expect((await send()).status).toBe(403)
      expect((await list()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = ARRAY['gdpr:manage'] WHERE tenant_id = $1 AND id = $2", [tenantId, roleId])
      expect((await send({ kind: 'export', email: 'bad email' })).status).toBe(422)
      expect((await send(body, '')).status).toBe(422)
      const confirmed = await Promise.all([send(), send({ ...body, email: 'subject@example.test' })])
      expect(confirmed.map(response => response.status)).toEqual([201, 201])
      const request = privacyRequestSchema.parse(await confirmed[0]?.json())
      expect(request).toMatchObject({ kind: 'export', status: 'recorded', completedAt: null })
      expect(await confirmed[1]?.json()).toEqual(request)
      expect((await send({ ...body, kind: 'erase' })).status).toBe(409)
      const erase = await send({ ...body, kind: 'erase' }, 'separate')
      expect(erase.status).toBe(201)
      const recorded = privacyRequestSchema.parse(await erase.json())
      expect(recorded).toMatchObject({ kind: 'erase', status: 'recorded', completedAt: null })
      expect(await pool.query("SELECT payload->'data' AS data FROM core.outbox WHERE tenant_id = $1 AND type = 'gdpr.request.created'", [tenantId]))
        .toEqual(expect.arrayContaining([{ data: { kind: 'export' } }, { data: { kind: 'erase' } }]))
      expect(await secrets.get({ tenantId, owner: 'core-gdpr', name: request.id })).toBe('subject@example.test')
      const first = privacyRequestPageSchema.parse(await (await list('?limit=1')).json())
      const cursor = first.nextCursor ?? expect.unreachable('Expected a next page')
      const secondPage = privacyRequestPageSchema.parse(await (await list('?limit=1&cursor=' + cursor)).json())
      expect(new Set([...first.items, ...secondPage.items].map(entry => entry.id))).toEqual(new Set([request.id, recorded.id]))
      expect(secondPage.nextCursor).toBeNull()
      expect((await list('?cursor=wrong')).status).toBe(422)

      const otherTenant = newId('tnt')
      const otherRole = newId('rol')
      const otherUser = newId('usr')
      await pool.query("INSERT INTO core.tenants (id,slug,name,status,plan_id) VALUES ($1,'other-privacy','Other privacy','active','realtime-test')", [otherTenant])
      await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other@example.test','Other owner')", [otherUser])
      await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['gdpr:manage'])", [otherRole, otherTenant])
      await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')",
        [newId('mem'), otherTenant, otherUser, otherRole])
      const session = await sessions.issue(otherUser, { mfaSatisfied: false })
      await sessions.switchTenant(session, otherTenant)
      const otherCookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
      expect(privacyRequestPageSchema.parse(await (await list('', otherCookie)).json()).items).toEqual([])
      const other = await send(body, 'intake', { cookie: otherCookie, csrfToken: session.csrfToken })
      expect(other.status).toBe(201)
      const otherRequest = privacyRequestSchema.parse(await other.json())
      expect(otherRequest.id).not.toBe(request.id)
      expect(await secrets.get({ tenantId: otherTenant, owner: 'core-gdpr', name: request.id })).toBeNull()
      const hashes = await pool.query('SELECT tenant_id, subject_email_hash FROM core.gdpr_requests WHERE id = ANY($1::text[])', [[request.id, otherRequest.id]])
      expect(hashes).toHaveLength(2)
      expect(hashes[0]?.subject_email_hash).toMatch(/^[a-f0-9]{64}$/u)
      expect(hashes[0]?.subject_email_hash).not.toBe(hashes[1]?.subject_email_hash)
      expect(await database.withTenant(otherTenant, tx => tx.query('SELECT id FROM core.gdpr_requests WHERE id = $1', [request.id]))).toEqual([])
    } finally { await kernel.stop() }
  })
}, 20_000)
