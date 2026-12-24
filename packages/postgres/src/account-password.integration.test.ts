import { createFirstPlatformAdmin, createIdentitySessions, createPasswordVerifier, createRateLimiter, defaultTenantSecurityPolicy, hashPassword, newId, readAccountPasswordPolicy, RequestContextStore, runCoreMigrations } from '@wrongform/kernel'
import { createAccountPasswordRoutes, createHttpApp, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('changes an existing password under the account’s strongest active policy', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId, roleId } = await seedRealtimeForm(pool, masterKey)
    const email = 'password-owner@example.test'
    const previous = 'old'
    const passwordPrefix = ' Güçlü yerel parola '.repeat(4)
    const candidates = [passwordPrefix + 'A ', passwordPrefix + 'B '] as const
    const { id } = await createFirstPlatformAdmin(pool, { email, name: 'Password test', password: 'Synthetic initial password!' })
    await pool.query('UPDATE core.users SET password_hash = $2 WHERE id = $1', [id, await hashPassword(previous)])
    await expect(database.withPlatform('identity', sql => readAccountPasswordPolicy(sql, id)))
      .resolves.toEqual({ minLength: 8, requiresBreachList: false })
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ($1,$2,$3,$4,'active')`, [newId('mem'), tenantId, id, roleId])
    const policy = { ...defaultTenantSecurityPolicy(12), passwordPolicy: { minLength: 20, disallowBreached: false } }
    await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1', [tenantId, policy])
    const additionalTenant = newId('tnt')
    const additionalRole = newId('rol')
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id, security_policy)
      SELECT $2, 'password-other', 'Other', 'active', plan_id, $3 FROM core.tenants WHERE id = $1`,
    [tenantId, additionalTenant, { ...policy, passwordPolicy: { minLength: 12, disallowBreached: false } }])
    await pool.query(`INSERT INTO core.roles (id, tenant_id, key, name, permissions) VALUES ($1,$2,'test','Test','{}')`, [additionalRole, additionalTenant])
    await pool.query(`INSERT INTO core.memberships (id, tenant_id, user_id, role_id, status)
      VALUES ($1,$2,$3,$4,'active')`, [newId('mem'), additionalTenant, id, additionalRole])
    const sessions = createIdentitySessions(database, { masterKey, mfaRequiredForPlatformAdmins: false })
    const session = await sessions.issue(id, { mfaSatisfied: false, method: 'password' })
    const otherSession = await sessions.issue(id, { mfaSatisfied: false, method: 'password' })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: new RequestContextStore() }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: createAccountPasswordRoutes(sessions, () => true),
    })
    const cookie = sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
    const address = 'https://forms.example.test/api/v1/me/password'
    const get = () => app.fetch(new Request(address, { headers: { cookie } }))
    const change = (currentPassword: string, newPassword: string, csrfToken = session.csrfToken) =>
      app.fetch(new Request(address, { method: 'POST', headers: { cookie, 'x-wf-csrf': csrfToken, 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }) }))
    const login = createPasswordVerifier(database)
    expect(await login.verify({ email, password: previous })).toBe(id)
    await pool.query('UPDATE core.tenants SET security_policy = $3 WHERE id IN ($1, $2)',
      [tenantId, additionalTenant, { ...policy, passwordPolicy: { minLength: 1, disallowBreached: false } }])
    expect(await (await get()).json()).toEqual({ available: true, minLength: 8 })
    expect((await change(previous, '🌿'.repeat(7))).status).toBe(422)
    await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1', [tenantId, policy])
    expect(await (await get()).json()).toEqual({ available: true, minLength: 20 })
    expect((await change(previous, candidates[0], 'invalid')).status).toBe(403)
    expect((await change('wrong synthetic password', candidates[0])).status).toBe(422)
    expect((await change(previous, 'short password')).status).toBe(422)
    const refused = await change(previous, email.toUpperCase())
    expect(refused.status).toBe(422)
    expect(await refused.json()).toMatchObject({ code: 'validation.password_context' })
    const common = await change(previous, 'QWERTYUIOPASDFGH')
    expect(common.status).toBe(422)
    expect(await common.json()).toMatchObject({ code: 'validation.password_common' })
    expect(await login.verify({ email, password: previous })).toBe(id)
    const [first, second] = await Promise.all([change(previous, candidates[0]), change(previous, candidates[1])])
    expect([first.status, second.status].sort()).toEqual([204, 422])
    const next = candidates[first.status === 204 ? 0 : 1]
    const rejected = candidates[first.status === 204 ? 1 : 0]
    expect(await sessions.verify(session.token)).toMatchObject({ id: session.id, userId: id })
    expect(await sessions.verify(otherSession.token)).toMatchObject({ id: otherSession.id, userId: id })
    expect(await login.verify({ email, password: previous })).toBeNull()
    expect(await login.verify({ email, password: rejected })).toBeNull()
    expect(next.length).toBeGreaterThan(64)
    expect(await login.verify({ email, password: next })).toBe(id)
    expect(await login.verify({ email, password: next.trim() })).toBeNull()
    const [existing] = await pool.query(`UPDATE core.users u SET password_hash = (
      SELECT password_hash FROM core.users WHERE id = $1
    ) WHERE u.email = 'editor@example.test' RETURNING u.id`, [id])
    const memberId = existing?.id
    if (typeof memberId !== 'string') throw new Error('Missing fixture organization member')
    const providerId = newId('sam')
    await pool.query(`INSERT INTO core.saml_providers (id,tenant_id,name,idp_entity_id,entry_point,certificates,email_attribute,claim_mapping,enabled)
      VALUES ($1,$2,'Fixture','urn:password-fixture','https://fixture.example.test/saml',ARRAY['fixture'],'mail','{}',true)`, [providerId, tenantId])
    const scoped = await database.withPlatform('identity', tx => sessions.issueAfterSaml(tx, memberId, { tenantId, providerId, providerRevision: '1' }, {}))
    const scopedCookie = sessionCookies(scoped).map(value => value.split(';', 1)[0]).join('; ')
    expect((await app.fetch(new Request(address, { method: 'POST', headers: { cookie: scopedCookie, 'x-wf-csrf': scoped.csrfToken,
      'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: next, newPassword: previous }) }))).status).toBe(401)
    await pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1',
      [tenantId, { ...policy, passwordPolicy: { ...policy.passwordPolicy, disallowBreached: true } }])
    expect(await (await get()).json()).toEqual({ available: false, minLength: 20 })
    expect((await change(next, previous)).status).toBe(422)
    expect(await pool.query(`SELECT action, data FROM core.audit_log WHERE action = 'auth.password.changed' AND subject_id = $1`, [id]))
      .toEqual([{ action: 'auth.password.changed', data: {} }])
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('accepts JSON-escaped passwords and closes other sessions only when the change commits', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database } = await seedRealtimeForm(pool, masterKey)
    const email = 'password-rotation@example.test'
    const currentPassword = '🌿'.repeat(1_024)
    const newPassword = '🧪'.repeat(1_024)
    const { id } = await createFirstPlatformAdmin(pool, { email, name: 'Rotation fixture', password: currentPassword })
    const [editor] = await pool.query("SELECT id FROM core.users WHERE email::text = 'editor@example.test'")
    if (typeof editor?.id !== 'string') throw new Error('Missing fixture editor')
    const sessions = createIdentitySessions(database, { masterKey, mfaRequiredForPlatformAdmins: false })
    const current = await sessions.issue(id, { mfaSatisfied: false, method: 'password' })
    const other = await sessions.issue(id, { mfaSatisfied: false, method: 'magic-link' })
    const unrelated = await sessions.issue(editor.id, { mfaSatisfied: false, method: 'password' })
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: new RequestContextStore() }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: createAccountPasswordRoutes(sessions, () => true),
    })
    const cookie = sessionCookies(current).map(value => value.split(';', 1)[0]).join('; ')
    function escapedBody(replacement: string) {
      return JSON.stringify({ currentPassword, newPassword: replacement, revokeOtherSessions: true })
        .replace(/[\u{10000}-\u{10ffff}]/gu, character =>
          [character.charCodeAt(0), character.charCodeAt(1)].map(unit => '\\u' + unit.toString(16)).join(''))
    }
    const body = escapedBody(newPassword)
    expect(Buffer.byteLength(body)).toBeGreaterThan(16_384)
    const change = (input = body) => app.fetch(new Request('https://forms.example.test/api/v1/me/password', {
      method: 'POST', headers: { cookie, 'x-wf-csrf': current.csrfToken, 'content-type': 'application/json' },
      body: input,
    }))
    const login = createPasswordVerifier(database)
    expect((await change(body + ' '.repeat(32_768))).status).toBe(413)
    expect((await change(escapedBody(newPassword + '🧪'))).status).toBe(422)
    await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_revocation_rollback CHECK (action <> 'auth.sessions.revoked') NOT VALID")
    expect((await change()).status).toBe(500)
    expect(await login.verify({ email, password: currentPassword })).toBe(id)
    expect(await sessions.verify(other.token)).toMatchObject({ id: other.id })

    await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_revocation_rollback')
    expect((await change()).status).toBe(204)
    expect(await login.verify({ email, password: currentPassword })).toBeNull()
    expect(await login.verify({ email, password: newPassword })).toBe(id)
    expect(await sessions.verify(current.token)).toMatchObject({ id: current.id })
    expect(await sessions.verify(other.token)).toBeNull()
    expect(await sessions.verify(unrelated.token)).toMatchObject({ id: unrelated.id })
    expect(await pool.query("SELECT action, data FROM core.audit_log WHERE subject_id = $1 AND action IN ('auth.password.changed', 'auth.sessions.revoked') ORDER BY seq", [id]))
      .toEqual([{ action: 'auth.password.changed', data: {} }, { action: 'auth.sessions.revoked', data: { reason: 'password-change', count: 1 } }])
  })
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('creates the first password only from a recent verified sign-in to an account without one', { timeout: 20_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId } = await seedRealtimeForm(pool, masterKey)
    const email = 'editor@example.test'
    const [editor] = await pool.query('SELECT id, password_hash FROM core.users WHERE email::text = $1', [email])
    const id = editor?.id
    if (typeof id !== 'string') throw new Error('Missing fixture editor')
    expect(editor?.password_hash).toBeNull()
    const policy = { ...defaultTenantSecurityPolicy(12), passwordPolicy: { minLength: 20, disallowBreached: false } }
    const setPolicy = (value: typeof policy) => pool.query('UPDATE core.tenants SET security_policy = $2 WHERE id = $1', [tenantId, value])
    await setPolicy(policy)
    const sessions = createIdentitySessions(database, { masterKey, mfaRequiredForPlatformAdmins: false })
    const issue = () => sessions.issue(id, { mfaSatisfied: false, method: 'magic-link' })
    const session = await issue()
    const other = await issue()
    let provider = true
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: new RequestContextStore() }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: createAccountPasswordRoutes(sessions, () => provider),
    })
    const address = 'https://forms.example.test/api/v1/me/password'
    const cookies = (proof: Parameters<typeof sessionCookies>[0]) => sessionCookies(proof).map(value => value.split(';', 1)[0]).join('; ')
    const status = async () => (await app.fetch(new Request(address, { headers: { cookie: cookies(session) } }))).json()
    const send = (method: 'POST' | 'PUT', body: object, proof: Parameters<typeof sessionCookies>[0] = session, csrf = proof.csrfToken) =>
      app.fetch(new Request(address, { method, headers: { cookie: cookies(proof), 'x-wf-csrf': csrf, 'content-type': 'application/json' },
        body: JSON.stringify(body) }))
    const refuse = async (response: Response, code: number, reason: string) => {
      expect(response.status).toBe(code)
      expect(await response.json()).toMatchObject({ code: reason })
    }
    const candidates = ['First synthetic password A', 'First synthetic password B'] as const
    const [newPassword] = candidates

    expect(await status()).toEqual({ available: false, minLength: 20, canCreate: true })
    await refuse(await send('PUT', { newPassword }, session, 'invalid'), 403, 'auth.csrf_invalid')
    await refuse(await send('POST', { currentPassword: newPassword, newPassword }), 422, 'validation.current_password')
    await refuse(await send('PUT', { newPassword: 'Too short' }), 422, 'validation.password_too_short')
    await refuse(await send('PUT', { newPassword: email }), 422, 'validation.password_context')
    provider = false
    expect(await status()).toEqual({ available: false, minLength: 20 })
    expect((await send('PUT', { newPassword })).status).toBeGreaterThanOrEqual(500)
    provider = true
    await setPolicy({ ...policy, passwordPolicy: { ...policy.passwordPolicy, disallowBreached: true } })
    expect(await status()).toEqual({ available: false, minLength: 20 })
    await refuse(await send('PUT', { newPassword }), 422, 'validation.password_policy_unavailable')
    await setPolicy(policy)

    await pool.query("UPDATE core.sessions SET created_at = created_at - interval '11 minutes' WHERE id = $1", [session.id])
    await refuse(await send('PUT', { newPassword }), 403, 'auth.session_reauthentication_required')
    await pool.query("UPDATE core.sessions SET created_at = created_at + interval '11 minutes' WHERE id = $1", [session.id])

    const providerId = newId('sam')
    await pool.query(`INSERT INTO core.saml_providers (id,tenant_id,name,idp_entity_id,entry_point,certificates,email_attribute,claim_mapping,enabled)
      VALUES ($1,$2,'Fixture','urn:first-password','https://fixture.example.test/saml',ARRAY['fixture'],'mail','{}',true)`, [providerId, tenantId])
    const scoped = await database.withPlatform('identity', tx => sessions.issueAfterSaml(tx, id, { tenantId, providerId, providerRevision: '1' }, {}))
    await refuse(await send('PUT', { newPassword }, scoped), 401, 'auth.unauthenticated')
    expect(await pool.query('SELECT password_hash FROM core.users WHERE id = $1', [id])).toEqual([{ password_hash: null }])

    const responses = await Promise.all(candidates.map(password => send('PUT', { newPassword: password, revokeOtherSessions: true })))
    expect(responses.map(response => response.status).sort()).toEqual([204, 409])
    const stored = candidates[responses[0]?.status === 204 ? 0 : 1]
    const login = createPasswordVerifier(database)
    expect(await login.verify({ email, password: stored })).toBe(id)
    expect(await status()).toEqual({ available: true, minLength: 20 })
    expect(await sessions.verify(session.token)).toMatchObject({ id: session.id })
    expect(await sessions.verify(other.token)).toBeNull()
    await refuse(await send('PUT', { newPassword: 'Another synthetic password' }), 409, 'conflict.password_exists')
    expect(await login.verify({ email, password: stored })).toBe(id)
    expect(await pool.query("SELECT action, data FROM core.audit_log WHERE subject_id = $1 AND action LIKE 'auth.password.%'", [id]))
      .toEqual([{ action: 'auth.password.created', data: {} }])
  })
})
