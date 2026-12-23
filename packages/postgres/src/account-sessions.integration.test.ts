import { v } from '@oxog/vld'
import { createIdentitySessions, RequestContextStore, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createSessionManagementRoutes, sessionCookies } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const sessionPage = v.strictObject({
  items: v.array(v.object({ id: v.string(), current: v.boolean() }).passthrough()),
  nextCursor: v.string().nullable(),
})

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('manages only active sessions in the authenticated account and provider scope', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database, tenantId } = await seedRealtimeForm(pool, masterKey)
    const [user] = await pool.query("SELECT id FROM core.users WHERE email = 'editor@example.test'")
    const userId = typeof user?.id === 'string' ? user.id : expect.unreachable('Expected an account')
    const otherId = newId('usr')
    await pool.query("INSERT INTO core.users (id,email,name) VALUES ($1,'other-session@example.test','Other account')", [otherId])
    const sessions = createIdentitySessions(database, { masterKey })
    const general = await sessions.issue(userId, { mfaSatisfied: false, method: 'password', userAgent: 'Main browser' })
    const remote = await sessions.issue(userId, { mfaSatisfied: false, method: 'passkey', userAgent: 'Remote browser', ip: '192.0.2.31' })
    const other = await sessions.issue(otherId, { mfaSatisfied: false, method: 'password' })
    const samlProvider = newId('sam')
    const otherProvider = newId('sam')
    await pool.query(`
      INSERT INTO core.saml_providers (id,tenant_id,name,idp_entity_id,entry_point,certificates,email_attribute,claim_mapping,enabled)
      VALUES ($1,$3,'Primary','urn:primary','https://idp.example.test/saml',ARRAY['fixture'],'mail','{}',true),
             ($2,$3,'Secondary','urn:secondary','https://idp.example.test/saml',ARRAY['fixture'],'mail','{}',true)
    `, [samlProvider, otherProvider, tenantId])
    const federated = (providerId: string) => database.withPlatform('identity', tx =>
      sessions.issueAfterSaml(tx, userId, { tenantId, providerId, providerRevision: '1' }, {}))
    const primary = await federated(samlProvider)
    const primaryPeer = await federated(samlProvider)
    const secondary = await federated(otherProvider)
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: new RequestContextStore() },
      routes: createSessionManagementRoutes({ sessions, resolvePermissions: async () => ({ tenant: new Set(), workspaces: new Map() }) }),
    })
    const url = 'https://forms.example.test/api/v1/me/sessions'
    type Credentials = Pick<typeof general, 'token' | 'csrfToken'>
    const header = (session: Credentials) => sessionCookies(session).map(value => value.split(';', 1)[0]).join('; ')
    const list = (session: Credentials, query = '') => app.fetch(new Request(url + query, { headers: { cookie: header(session) } }))
    const revoke = (session: Credentials, id: string, csrfToken = session.csrfToken) =>
      app.fetch(new Request(`${url}/${id}`, { method: 'DELETE', headers: { cookie: header(session), 'x-wf-csrf': csrfToken } }))
    const revokeAll = (session: Credentials, csrfToken = session.csrfToken) =>
      app.fetch(new Request(url, { method: 'DELETE', headers: { cookie: header(session), 'x-wf-csrf': csrfToken } }))

    expect((await app.fetch(new Request(url))).status).toBe(401)
    const all = await list(general)
    expect(all.status, await all.clone().text()).toBe(200)
    expect(all.headers.get('cache-control')).toBe('no-store')
    const body = sessionPage.parse(await all.json())
    expect(body.items).toHaveLength(6)
    expect(body.items).toContainEqual(expect.objectContaining({ id: general.id, current: true, method: 'password' }))
    expect(body.items).toContainEqual(expect.objectContaining({ id: remote.id, current: false, ip: '192.0.2.31', userAgent: 'Remote browser' }))
    expect(JSON.stringify(body)).not.toContain(general.token)
    expect(JSON.stringify(body)).not.toContain(other.id)
    const single = sessionPage.parse(await (await list(general, '?limit=1')).json())
    expect(single.items).toHaveLength(1)
    expect(single.nextCursor).toEqual(expect.any(String))
    const remainder = sessionPage.parse(await (await list(general, `?cursor=${single.nextCursor}`)).json())
    expect(remainder.items).toHaveLength(5)
    expect(remainder.items).not.toContainEqual(single.items[0])

    const onlyPrimary = sessionPage.parse(await (await list(primary)).json())
    expect(onlyPrimary.items).toHaveLength(2)
    expect(onlyPrimary.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: primary.id, current: true }), expect.objectContaining({ id: primaryPeer.id, current: false }),
    ]))
    expect(await (await revoke(primary, primaryPeer.id)).json()).toMatchObject({ code: 'auth.session_reauthentication_required' })
    expect(await (await revokeAll(primary)).json()).toMatchObject({ code: 'auth.session_reauthentication_required' })
    const reauthentication = await sessions.beginFederatedReauthentication(primary, 'saml')
    const subject = 'b'.repeat(64)
    await pool.query("INSERT INTO core.auth_identities (id, user_id, provider, subject) VALUES ($1,$2,'saml',$3)",
      [newId('aid'), userId, subject])
    const verifiedAt = new Date(Date.now() - 1_000)
    const complete = (candidate: string, time = verifiedAt) =>
      sessions.completeFederatedReauthentication('saml', reauthentication.scope, reauthentication.proof, candidate, time)
    expect(await complete('a'.repeat(64))).toBeNull()
    expect(await complete(subject, new Date(Date.now() - 11 * 60_000))).toBeNull()
    expect(await sessions.completeFederatedReauthentication('saml', { ...reauthentication.scope, providerId: otherProvider },
      reauthentication.proof, subject, verifiedAt)).toBeNull()
    expect(await sessions.completeFederatedReauthentication('saml', { ...reauthentication.scope, providerRevision: '2' },
      reauthentication.proof, subject, verifiedAt)).toBeNull()
    expect(await sessions.verify(primary.token)).not.toBeNull()
    const deadline = () => pool.query('SELECT created_at, expires_at, mfa_verified_at FROM core.sessions WHERE id = $1', [primary.id])
    const before = await deadline()
    const completed = await Promise.all([complete(subject), complete(subject)])
    const refreshed = completed.find(result => result !== null) ?? expect.unreachable('Expected the original session to be refreshed')
    expect(completed.filter(result => result !== null)).toHaveLength(1)
    expect(await deadline()).toEqual(before)
    expect(refreshed.csrfToken).not.toBe(primary.csrfToken)
    expect(await sessions.verify(primary.token)).toBeNull()
    expect(await sessions.verify(refreshed.token)).toMatchObject({ id: primary.id, userId, tenantId, mfaVerifiedAt: null })
    expect(await complete(subject)).toBeNull()
    expect((await revoke(refreshed, general.id)).status).toBe(204)
    expect((await revoke(refreshed, secondary.id)).status).toBe(204)
    expect(await sessions.verify(secondary.token)).not.toBeNull()
    expect((await revoke(general, other.id)).status).toBe(204)
    expect(await sessions.verify(other.token)).not.toBeNull()
    expect((await revoke(general, general.id)).status).toBe(409)
    expect((await revoke(general, remote.id, 'invalid')).status).toBe(403)
    await pool.query("UPDATE core.sessions SET created_at = statement_timestamp() - interval '11 minutes' WHERE id = $1", [general.id])
    const stale = await revoke(general, remote.id)
    expect(stale.status).toBe(403)
    expect(await stale.json()).toMatchObject({ code: 'auth.session_reauthentication_required' })
    expect((await revokeAll(general)).status).toBe(403)
    expect(await sessions.verify(remote.token)).not.toBeNull()
    // Completing a local factor makes an otherwise old session eligible again.
    await pool.query("UPDATE core.sessions SET mfa_verified_at = statement_timestamp(), mfa_method = 'totp' WHERE id = $1", [general.id])
    expect((await revoke(general, remote.id)).status).toBe(204)
    expect((await revoke(general, remote.id)).status).toBe(204)
    expect(await sessions.verify(remote.token)).toBeNull()
    expect(await sessions.verify(general.token)).not.toBeNull()
    expect((await revoke(refreshed, primaryPeer.id)).status).toBe(204)
    expect(await sessions.verify(primaryPeer.token)).toBeNull()
    const audit = await pool.query(`
      SELECT subject_id FROM core.audit_log WHERE action = 'auth.session.revoked' AND data->>'reason' = 'account'
    `)
    expect(audit).toHaveLength(2)
    expect(audit).toContainEqual({ subject_id: remote.id })
    expect(audit).toContainEqual({ subject_id: primaryPeer.id })

    const newPeer = await federated(samlProvider)
    expect((await revokeAll(refreshed)).status).toBe(204)
    expect(await sessions.verify(refreshed.token)).toBeNull()
    expect(await sessions.verify(newPeer.token)).toBeNull()
    expect(await sessions.verify(secondary.token)).not.toBeNull()
    expect(await sessions.verify(general.token)).not.toBeNull()
    expect((await revokeAll(general, 'invalid')).status).toBe(403)
    const remaining = sessionPage.parse(await (await list(general)).json()).items.map(session => session.id)
    expect(remaining).toHaveLength(3)
    await pool.query("ALTER TABLE core.audit_log ADD CONSTRAINT fixture_account_revocation CHECK (action <> 'auth.sessions.revoked') NOT VALID")
    expect((await revokeAll(general)).status).toBe(500)
    expect(sessionPage.parse(await (await list(general)).json()).items.map(session => session.id)).toEqual(remaining)
    await pool.query('ALTER TABLE core.audit_log DROP CONSTRAINT fixture_account_revocation')
    const closed = await revokeAll(general)
    expect(closed.status).toBe(204)
    expect(closed.headers.getSetCookie()).toHaveLength(2)
    expect(closed.headers.getSetCookie().every(cookie => cookie.includes('Max-Age=0'))).toBe(true)
    for (const expired of [general, primary, secondary]) expect(await sessions.verify(expired.token)).toBeNull()
    expect(await sessions.verify(other.token)).not.toBeNull()
    expect(await pool.query('SELECT id FROM core.sessions WHERE id = ANY($1::text[]) AND revoked_at IS NULL', [remaining])).toEqual([])
    expect(await pool.query(`
      SELECT subject_id, data FROM core.audit_log WHERE action = 'auth.sessions.revoked' AND data->>'reason' = 'account' ORDER BY seq
    `)).toEqual([{ subject_id: userId, data: { reason: 'account', count: 2 } },
      { subject_id: userId, data: { reason: 'account', count: remaining.length } }])
  })
})
