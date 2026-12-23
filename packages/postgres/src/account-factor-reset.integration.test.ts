import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIdentitySessions, createWrongformKernel, EventConsumers, newId, runCoreMigrations } from '@wrongform/kernel'
import { createFactorResetRoute, createHttpApp, createPlatformAuthenticator, registerFactorResetNotice, sessionCookies } from '@wrongform/server'
import { expect, test, vi } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { runInstallationCli } from './installation-cli-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('recovers an account without factors after an administrator checks the identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-factor-reset-'))
  try {
    await withTestDatabase(async ({ pool, url }) => {
      await runCoreMigrations(pool)
      const database = identityDatabase(pool, ['outbox'])
      const kernel = await createWrongformKernel({ directory: process.cwd(), database, plugins: [], hookLogger: { warn() {}, error() {} } })
      try {
        const sessions = createIdentitySessions(database, { masterKey: Buffer.alloc(32, 91) })
        async function account(email: string, platform = false, status = 'active') {
          const id = newId('usr')
          await pool.query("INSERT INTO core.users (id,email,name,locale,is_platform_admin,status) VALUES ($1,$2,'Account','tr',$3,$4)", [id, email, platform, status])
          await pool.query(`INSERT INTO core.auth_identities (id,user_id,provider,subject,data) VALUES ($1,$2,'totp',$2,'{"state":"active"}')`, [newId('aid'), id])
          await pool.query(`INSERT INTO core.passkey_credentials (id,user_id,rp_id,credential_id,public_key,counter,label)
            VALUES ($1,$2,'forms.example.test',$3,'\\x01'::bytea,0,'Key')`, [newId('pky'), id, 'credential-' + email.split('@')[0]])
          return id
        }
        const factors = async (id: string) => {
          const [row] = await pool.query(`SELECT (SELECT count(*)::int FROM core.auth_identities WHERE user_id = $1 AND provider = 'totp') AS totp,
            (SELECT count(*)::int FROM core.passkey_credentials WHERE user_id = $1 AND revoked_at IS NULL) AS passkeys`, [id])
          return row
        }
        const admin = await account('admin@example.test', true)
        const lockedAdmin = await account('locked-admin@example.test', true)
        const member = await account('member@example.test')
        const other = await account('other@example.test')
        await account('suspended@example.test', false, 'suspended')
        const issue = (id: string) => sessions.issue(id, { mfaSatisfied: true, method: 'password' })
        const current = await issue(admin)
        const memberSession = await issue(member)
        expect(await sessions.issue(member, { mfaSatisfied: false, method: 'password' })).toMatchObject({ mfaPending: true })

        const emailAvailable = vi.fn(async () => true)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests, authenticatePlatform: createPlatformAuthenticator({ sessions }) },
          routes: [createFactorResetRoute({ sessions, kernel, emailAvailable })],
        })
        const reset = (email: string, session = current, verification = 'video-call') => app.fetch(new Request(
          'https://forms.example.test/api/platform/v1/accounts/reset-factors', {
            method: 'POST', body: JSON.stringify({ email, verification }), headers: {
              'content-type': 'application/json', 'x-wf-csrf': session.csrfToken,
              cookie: sessionCookies(session).map(value => value.split(';', 1)[0]).join('; '),
            },
          }))
        async function refused(response: Response, status: number, code?: string) {
          expect(response.status).toBe(status)
          if (code) expect(await response.json()).toMatchObject({ code })
        }

        await expect(sessions.resetAccountFactors(memberSession, { email: 'other@example.test', verification: 'in-person' }, 'direct'))
          .rejects.toMatchObject({ code: 'auth.forbidden' })
        await refused(await reset('member@example.test', current, 'trusted'), 422)
        await refused(await reset('nobody@example.test'), 404, 'account.not_found')
        await refused(await reset('suspended@example.test'), 404, 'account.not_found')
        for (const address of ['admin@example.test', 'locked-admin@example.test']) {
          await refused(await reset(address), 409, 'conflict.platform_admin_factors')
        }
        const stale = await issue(admin)
        await pool.query(`UPDATE core.sessions SET created_at = statement_timestamp() - interval '11 minutes',
          mfa_verified_at = statement_timestamp() - interval '11 minutes' WHERE id = $1`, [stale.id])
        await refused(await reset('member@example.test', stale), 403, 'auth.session_reauthentication_required')

        await pool.query("ALTER TABLE core.outbox ADD CONSTRAINT fixture_reset CHECK (type <> 'account.factors_reset') NOT VALID")
        await refused(await reset('member@example.test'), 500)
        expect(await factors(member)).toEqual({ totp: 1, passkeys: 1 })
        expect(await sessions.verify(memberSession.token)).not.toBeNull()
        expect(await pool.query("SELECT id FROM core.audit_log WHERE action = 'auth.factors.reset'")).toEqual([])
        await pool.query('ALTER TABLE core.outbox DROP CONSTRAINT fixture_reset')

        const done = await reset('Member@EXAMPLE.test')
        expect(done.status).toBe(200)
        expect(await done.json()).toEqual({ authenticator: true, passkeys: 1, sessions: 2, emailAvailable: true })
        expect(await factors(member)).toEqual({ totp: 0, passkeys: 0 })
        expect(await factors(other)).toEqual({ totp: 1, passkeys: 1 })
        expect(await sessions.verify(memberSession.token)).toBeNull()
        expect(await sessions.verify(current.token)).not.toBeNull()
        expect(await sessions.issue(member, { mfaSatisfied: false, method: 'password' })).toMatchObject({ mfaPending: false, mfaVerifiedAt: null })
        emailAvailable.mockRejectedValueOnce(new Error('Mail fixture failed'))
        expect(await (await reset('member@example.test')).json()).toEqual({ authenticator: false, passkeys: 0, sessions: 1, emailAvailable: false })

        // Only the operator can recover a platform administrator, who must still enroll a new factor.
        const file = join(directory, 'database-url')
        await writeFile(file, url + '\n', { mode: 0o600 })
        const cli = (email: string, verification: string) => runInstallationCli(['reset-account-factors', '--database-url-file', file,
          '--email', email, '--verification', verification])
        const [invalid, unknown] = await Promise.all([cli('locked-admin@example.test', 'trusted'), cli('nobody@example.test', 'in-person')])
        expect([invalid.code, unknown.code]).toEqual([1, 1])
        expect(unknown.stderr).toContain('account.not_found')
        const recovered = await cli('locked-admin@example.test', 'in-person')
        expect(recovered.code, recovered.stderr).toBe(0)
        expect(JSON.parse(recovered.stdout)).toEqual({ authenticator: true, passkeys: 1, sessions: 0 })
        expect(await sessions.issue(lockedAdmin, { mfaSatisfied: false, method: 'password' })).toMatchObject({ mfaPending: true })

        expect(await pool.query(`SELECT tenant_id, actor, subject_id, data FROM core.audit_log WHERE action = 'auth.factors.reset' ORDER BY seq`)).toEqual([
          { tenant_id: null, actor: { type: 'user', id: admin }, subject_id: member,
            data: { verification: 'video-call', authenticator: true, passkeys: 1, revokedSessions: 2 } },
          { tenant_id: null, actor: { type: 'user', id: admin }, subject_id: member,
            data: { verification: 'video-call', authenticator: false, passkeys: 0, revokedSessions: 1 } },
          { tenant_id: null, actor: { type: 'system', id: null }, subject_id: lockedAdmin,
            data: { verification: 'in-person', authenticator: true, passkeys: 1, revokedSessions: 0 } },
        ])

        const send = vi.fn(async () => ({ providerId: 'fixture' }))
        const available = vi.fn(async () => true)
        const consumers = new EventConsumers()
        const { handler } = registerFactorResetNotice({ consumers, notify: { send }, available, publicUrl: 'https://forms.example.test' })
        const events = await pool.query("SELECT payload FROM core.outbox WHERE type = 'account.factors_reset' ORDER BY id")
        expect(events).toHaveLength(3)
        const deliver = (payload: unknown) => database.withPlatform('outbox', sql => Promise.resolve(handler?.(
          payload as Parameters<NonNullable<typeof handler>>[0],
          { transaction: sql, signal: new AbortController().signal, now: new Date() } as Parameters<NonNullable<typeof handler>>[1])))
        for (const { payload } of events) await deliver(payload)
        expect(send.mock.calls).toEqual(['member', 'member', 'locked-admin'].map(name => [{
          to: name + '@example.test', locale: 'tr', template: 'factors-reset', data: { url: 'https://forms.example.test/admin/login' },
        }]))
        available.mockResolvedValue(false)
        await deliver(events[0]?.payload)
        expect(send).toHaveBeenCalledTimes(3)
      } finally { await kernel.stop() }
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 40_000)
