import { createFirstPlatformAdmin, createIdentitySessions, createPasswordVerifier, createRateLimiter, RequestContextStore,
  runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { createHttpApp, createPasswordRecoveryRoutes } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const origin = 'https://forms.example.test'
const email = 'recovery-http@example.test'
const oldPassword = 'Fixture originating password'
const newPassword = 'Fixture replacement password'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('delivers an email-only recovery proof and accepts it only in the initiating browser', { timeout: 25_000 }, async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 54)
    const { database } = await seedRealtimeForm(pool, masterKey)
    const { id } = await createFirstPlatformAdmin(pool, { email, name: 'Recovery fixture', password: oldPassword })
    const sessions = createIdentitySessions(database, { masterKey, mfaRequiredForPlatformAdmins: false })
    const session = await sessions.issue(id, { mfaSatisfied: false, method: 'password' })
    const sent: URL[] = []
    const passkeyProvider = {
      async registrationOptions() { return {} }, async verifyRegistration() { return null }, async verifyAuthentication() { return null },
      async authenticationOptions({ challenge, rpId }: { challenge: string; rpId: string }) {
        return { challenge, rpId, userVerification: 'required', timeout: 60_000, allowCredentials: [] }
      },
    }
    const app = createHttpApp({
      version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
      security: { requests: new RequestContextStore(), publicUrl: origin }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
      routes: createPasswordRecoveryRoutes({ database, publicUrl: origin, mfaRequiredForPlatformAdmins: false,
        secretKeys: new SecretKeyRing(1, [{ version: 1, key: masterKey }]),
        passwordAvailable: () => true, totpAvailable: () => false, passkeyProvider: () => passkeyProvider,
        email: { ready: async () => true, async deliver(_email, _locale, url) { sent.push(new URL(url)) }, onFailure: () => {} },
      }),
    })
    const post = (path: string, value: unknown, cookie?: string, requestingOrigin = origin) => app.fetch(
      new Request(`${origin}/api/v1/auth/password-recovery/${path}`, { method: 'POST', body: JSON.stringify(value),
        headers: { origin: requestingOrigin, 'content-type': 'application/json', ...(cookie && { cookie }) },
      }), '192.0.2.21')
    expect((await post('email', { email }, undefined, 'https://other.example.test')).status).toBe(403)
    const [known, unknown] = await Promise.all([post('email', { email }), post('email', { email: 'unknown@example.test' })])
    expect([known.status, unknown.status]).toEqual([202, 202])
    expect(await known.text()).toBe(await unknown.text())
    const marker = known.headers.get('set-cookie') ?? expect.unreachable('Expected recovery browser proof')
    expect(marker).toMatch(/^__Host-wf_password_recovery=[A-Za-z0-9_-]+; Max-Age=300; Path=\/; Secure; HttpOnly; SameSite=Strict$/u)
    const [cookie] = marker.split(';')
    await expect.poll(() => sent.length).toBe(1)
    const [link] = sent
    expect(link?.origin).toBe(origin)
    expect(link?.pathname).toBe('/admin/login')
    expect(link?.searchParams.get('recovery')).toBe('email')
    const payload = { method: 'email', challenge: link?.hash.slice(1), newPassword }
    expect((await post('email/passkey', { challenge: payload.challenge })).status).toBe(401)
    const extraFactor = await post('email/passkey', { challenge: payload.challenge }, cookie)
    expect(extraFactor.status).toBe(200)
    expect(await extraFactor.json()).toMatchObject({ challenge: expect.not.stringContaining(payload.challenge ?? ''),
      options: { rpId: 'forms.example.test', userVerification: 'required', allowCredentials: [] } })
    expect((await post('complete', payload, unknown.headers.get('set-cookie')?.split(';')[0])).status).toBe(401)
    const refused = await post('complete', { ...payload, newPassword: 'wrong form' }, cookie)
    expect(refused.status).toBe(422)
    expect(await refused.json()).toMatchObject({ code: 'validation.password_context' })
    expect(refused.headers.getSetCookie()).toEqual([])
    const common = await post('complete', { ...payload, newPassword: 'Password123' }, cookie)
    expect(common.status).toBe(422)
    expect(await common.json()).toMatchObject({ code: 'validation.password_common' })
    expect(common.headers.getSetCookie()).toEqual([])
    const reset = await post('complete', payload, cookie)
    expect(reset.status).toBe(204)
    expect(reset.headers.getSetCookie()).toEqual(['__Host-wf_password_recovery=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict'])
    expect((await post('complete', payload, cookie)).status).toBe(401)
    expect(await sessions.verify(session.token)).toBeNull()
    expect(await createPasswordVerifier(database).verify({ email, password: newPassword })).toBe(id)
    expect((await post('email', { email: 'invalid' })).status).toBe(422)
    for (let attempt = 0; attempt < 50; attempt++) await post('email', { email: 'invalid' })
    expect((await post('email', { email })).status).toBe(429)
    expect(sent).toHaveLength(1)
  })
})
