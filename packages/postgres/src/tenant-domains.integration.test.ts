import { v } from '@oxog/vld'
import { createIdentitySessions, createRateLimiter, createWrongformKernel, digestOpaqueToken, newId, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createTenantAuthenticator, createTenantDomainRoutes, createTlsPermissionApp, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const domainSchema = v.object({ id: v.string(), hostname: v.string(), proof: v.string().nullable().exactOptional() })
const collection = v.object({ items: v.array(domainSchema), nextCursor: v.string().nullable() })
const base = 'https://forms.example.test'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('reserves normalized hostnames with tenant isolation and concurrent plan limits', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 27)
    const { database, tenantId, roleId, cookie, csrfToken } = await seedRealtimeForm(pool, masterKey)
    const foreignId = newId('tnt')
    const foreignUser = newId('usr')
    const foreignRole = newId('rol')
    await pool.query("UPDATE core.plans SET limits = '{\"customDomains\":1}' WHERE id = 'realtime-test'")
    await pool.query("INSERT INTO core.tenants (id,slug,name,plan_id,status) VALUES ($1,'other','Other','realtime-test','active')", [foreignId])
    await pool.query("INSERT INTO core.users (id,name,email) VALUES ($1,'Other','other-owner@example.test')", [foreignUser])
    await pool.query("INSERT INTO core.roles (id,tenant_id,key,name,permissions) VALUES ($1,$2,'owner','Owner',ARRAY['domains:manage'])", [foreignRole, foreignId])
    await pool.query("INSERT INTO core.memberships (id,tenant_id,user_id,role_id,status) VALUES ($1,$2,$3,$4,'active')", [newId('mem'), foreignId, foreignUser, foreignRole])
    const sessions = createIdentitySessions(database, { masterKey })
    const other = await sessions.issue(foreignUser, { mfaSatisfied: false })
    await sessions.switchTenant(other, foreignId)
    const otherCookie = sessionCookies(other).map(value => value.split(';', 1)[0]).join('; ')
    const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [],
      secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]), hookLogger: { warn() {}, error() {} } })
    const { resolvePermissions } = kernel.authorization ?? expect.unreachable('Missing permission resolver')
    let publishedProof = ''
    let enterLookup: (() => void) | undefined
    let releaseLookup: (() => void) | undefined
    const lookupStarted = new Promise<void>(resolve => { enterLookup = resolve })
    const lookupDone = new Promise<void>(resolve => { releaseLookup = resolve })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: createTenantDomainRoutes(kernel, new URL(base), async input => {
        if (input.method === 'http') {
          enterLookup?.()
          await lookupDone
        }
        return input.proof === publishedProof
      }),
      security: { requests: kernel.requests, authenticate: createTenantAuthenticator({ database, sessions, resolvePermissions }) },
    })
    function request(path = '', method = 'GET', body?: object, headers?: Record<string, string>, foreign = false) {
      return app.fetch(new Request(base + '/api/v1/domains' + path, { method,
        headers: { cookie: foreign ? otherCookie : cookie, 'x-wf-csrf': foreign ? other.csrfToken : csrfToken,
          ...(body && { 'Content-Type': 'application/json' }), ...headers },
        ...(body && { body: JSON.stringify(body) }),
      }), '127.0.0.1')
    }
    const match = (response: Response) => ({ 'If-Match': response.headers.get('etag') ?? expect.unreachable('Missing domain revision') })
    const archive = (path: string, revision: Response, foreign = false) => request(path, 'DELETE', undefined, match(revision), foreign)
    try {
      expect((await request()).status).toBe(403)
      await pool.query("UPDATE core.roles SET permissions = array_append(permissions, 'domains:manage') WHERE id = $1", [roleId])
      for (const hostname of ['127.0.0.1', 'https://example.test', 'büro.example:443', 'büro.example/path', 'forms.example.test.', 'localhost']) {
        expect((await request('', 'POST', { hostname })).status).toBe(422)
      }

      const key = { 'Idempotency-Key': 'register-domain' }
      const hostname = 'xn--bro-hoa.example'
      const [created, replay] = await Promise.all([
        request('', 'POST', { hostname: 'BÜRO.Example.' }, key),
        request('', 'POST', { hostname }, key),
      ])
      expect([created.status, replay.status]).toEqual([201, 201])
      const record = domainSchema.parse(await created.json())
      expect(record).toMatchObject({ hostname })
      expect(domainSchema.parse(await replay.json())).toEqual(record)
      const path = '/' + record.id
      const current = await request(path)
      expect(current.headers.get('cache-control')).toBe('no-store')
      const detail = domainSchema.parse(await current.json())
      expect(detail.proof).toMatch(/^[A-Za-z0-9_-]{43}$/u)
      const proof = detail.proof ?? expect.unreachable('Missing verification proof')
      expect((await request(path, 'GET', undefined, undefined, true)).status).toBe(404)
      expect(await database.withTenant(foreignId, tx => tx.query('SELECT id FROM core.tenant_domains WHERE id = $1', [record.id]))).toEqual([])
      const hidden = await database.withTenant(foreignId, tx => tx.query("SELECT name FROM core.secrets WHERE owner = 'domains' AND name = $1", [record.id]))
      expect(hidden).toEqual([])
      expect(collection.parse(await (await request()).json()).items).toEqual([record])
      expect(await pool.query('SELECT verification_token_hash FROM core.tenant_domains WHERE id = $1', [record.id]))
        .toEqual([{ verification_token_hash: digestOpaqueToken(proof) }])

      const quota = await request('', 'POST', { hostname: 'secondary.example' })
      expect(quota.status).toBe(402)
      expect(await quota.json()).toMatchObject({ code: 'quota.custom_domains' })
      const duplicate = await request('', 'POST', { hostname }, undefined, true)
      expect(duplicate.status).toBe(409)
      expect(await duplicate.json()).toMatchObject({ code: 'conflict.domain_hostname' })
      await pool.query("UPDATE core.tenant_domains SET verified_at = now(), tls_status = 'issued' WHERE id = $1", [record.id])
      expect((await archive(path, current)).status).toBe(204)
      const archived = await request(path)
      expect((await archived.json())).toMatchObject({ archivedAt: expect.any(String), proof: null })
      expect(collection.parse(await (await request()).json()).items).toEqual([])
      expect(collection.parse(await (await request('?archived=true')).json()).items[0]?.id).toBe(record.id)

      const claimed = await request('', 'POST', { hostname }, undefined, true)
      expect(claimed.status).toBe(201)
      const claimPath = '/' + domainSchema.parse(await claimed.json()).id
      const restore = (revision: Response) => request(path, 'PATCH', { archived: false }, match(revision))
      expect((await restore(current)).status).toBe(409)
      const unavailable = await restore(archived)
      expect(unavailable.status).toBe(409)
      expect(await unavailable.json()).toMatchObject({ code: 'conflict.domain_hostname' })
      expect((await archive(claimPath, claimed, true)).status).toBe(204)

      const [raceLeft, raceRight] = await Promise.all([
        request('', 'POST', { hostname: 'first.example' }), request('', 'POST', { hostname: 'second.example' }),
      ])
      expect([raceLeft.status, raceRight.status].sort()).toEqual([201, 402])
      const winner = raceLeft.status === 201 ? raceLeft : raceRight
      expect((await restore(archived)).status).toBe(402)
      expect((await archive('/' + domainSchema.parse(await winner.json()).id, winner)).status).toBe(204)
      expect((await restore(archived)).status).toBe(200)
      const restored = await (await request(path)).json()
      expect(restored).toMatchObject({ verifiedAt: null, archivedAt: null, tlsStatus: 'pending', proof: expect.any(String) })
      expect(domainSchema.parse(restored).proof).not.toBe(proof)
      const logs = await pool.query(`
        SELECT type, payload->'data' AS payload FROM core.outbox WHERE tenant_id = $1 AND type LIKE 'domain.%' ORDER BY occurred_at
      `, [tenantId])
      expect(logs).toEqual(['domain.created', 'domain.archived', 'domain.created', 'domain.archived', 'domain.restored']
        .map(type => ({ type, payload: {} })))
      const verification = (revision: Response, method = 'dns', foreign = false) =>
        request(path + '/verify', 'POST', { method }, match(revision), foreign)
      const pending = await request(path)
      expect((await verification(pending, 'dns', true)).status).toBe(404)
      publishedProof = proof
      const oldProof = await verification(pending)
      expect(oldProof.status).toBe(422)
      expect(await oldProof.json()).toMatchObject({ code: 'validation.domain_proof' })
      publishedProof = domainSchema.parse(restored).proof ?? expect.unreachable('Missing updated proof')
      const pendingLookup = verification(pending, 'http')
      await lookupStarted
      try {
        expect((await archive(path, pending)).status).toBe(204)
      } finally { releaseLookup?.() }
      expect((await pendingLookup).status).toBe(409)
      const archivedAgain = await request(path)
      expect((await verification(archivedAgain)).status).toBe(409)
      expect((await restore(archivedAgain)).status).toBe(200)
      const newest = await request(path)
      publishedProof = domainSchema.parse(await newest.json()).proof ?? expect.unreachable('Missing new proof')
      const ask = createTlsPermissionApp(database)
      const askUrl = `http://internal.example.test/api/internal/tls/allowed?domain=${hostname}`
      expect((await ask.fetch(new Request(askUrl), '127.0.0.1')).status).toBe(404)
      const verified = await verification(newest)
      expect(verified.status).toBe(200)
      const verifiedBody = await verified.json()
      expect(verifiedBody).toMatchObject({ verifiedAt: expect.any(String), tlsStatus: 'pending', archivedAt: null })
      expect(verifiedBody).not.toHaveProperty('proof')
      const verifiedAgain = await verification(verified)
      expect(verifiedAgain.status).toBe(200)
      expect(await verifiedAgain.json()).toEqual(verifiedBody)
      const allowed = await ask.fetch(new Request(askUrl.replace(hostname, 'B%C3%9CRO.EXAMPLE.')), '::ffff:172.18.0.7')
      expect(allowed.status).toBe(200)
      expect(await allowed.text()).toBe('')
      expect(allowed.headers.get('cache-control')).toBe('no-store')
      expect((await ask.fetch(new Request(askUrl, { headers: { 'X-Forwarded-For': '127.0.0.1' } }), '203.0.113.8')).status).toBe(404)
      expect((await ask.fetch(new Request(askUrl + '&domain=' + hostname), '192.168.10.2')).status).toBe(404)
      expect((await app.fetch(new Request(askUrl), '127.0.0.1')).status).toBe(404)
      await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
      expect((await ask.fetch(new Request(askUrl), '127.0.0.1')).status).toBe(404)
      await pool.query("UPDATE core.tenants SET status = 'active' WHERE id = $1", [tenantId])
      expect((await archive(path, verifiedAgain)).status).toBe(204)
      expect((await ask.fetch(new Request(askUrl), '127.0.0.1')).status).toBe(404)
      expect(await pool.query("SELECT payload->'data' AS payload FROM core.outbox WHERE tenant_id = $1 AND type = 'domain.verified'",
        [tenantId])).toEqual([{ payload: { method: 'dns' } }])
    } finally { await kernel.stop() }
  })
}, 25_000)
