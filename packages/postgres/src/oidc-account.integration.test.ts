import { newId, runCoreMigrations } from '@wrongform/kernel'
import { associateOidcAccount } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('associates only verified OIDC accounts and rolls back an unfinished sign-in', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId } = await seedRealtimeForm(pool, Buffer.alloc(32, 156))
    const providerId = newId('oid')
    const issuer = 'https://identity.example.test/'
    await pool.query(`INSERT INTO core.oidc_providers (id, tenant_id, name, issuer, client_id, scopes, trusted_origins, claim_mapping, enabled)
      VALUES ($1, $2, 'Work account', $3, 'wrongform', ARRAY['email'], ARRAY[]::text[], '{}', true)`, [providerId, tenantId, issuer])
    const attempt = { tenantId, providerId, providerRevision: '1' }
    function proof(subject: string, claims: Readonly<Record<string, unknown>>) { return { issuer, subject, claims } }
    function link(subject: string, claims: Readonly<Record<string, unknown>>, scope = attempt) {
      return database.withPlatform('identity', tx => associateOidcAccount(tx, scope, proof(subject, claims)))
    }
    const verifiedEmail = { email: 'editor@example.test', email_verified: true }
    await expect(link('editor', verifiedEmail)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await pool.query(`INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
      VALUES ($1, $2, 'example.test', repeat('a', 64), statement_timestamp())`, [newId('dom'), tenantId])
    await expect(link('editor', { ...verifiedEmail, email_verified: 'true' })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await expect(link('editor', verifiedEmail, { ...attempt, tenantId: newId('tnt') })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    const editor = await link('editor', verifiedEmail)
    expect(editor).toMatchObject({ created: false, linked: true })
    await expect(link('editor', {})).resolves.toEqual({ id: editor.id, created: false, linked: false })
    await pool.query('UPDATE core.users SET is_platform_admin = true WHERE id = $1', [editor.id])
    await expect(link('editor', verifiedEmail)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await expect(link('new', { email: 'new@example.org', email_verified: false })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    const newcomerEmail = { email: 'NEW@EXAMPLE.ORG', email_verified: true, name: ' New User ' }
    await expect(database.withPlatform('identity', async tx => {
      await associateOidcAccount(tx, attempt, proof('new', newcomerEmail))
      throw new Error('Membership denied by fixture')
    })).rejects.toThrow('Membership denied by fixture')
    await expect(pool.query('SELECT id FROM core.users WHERE email = $1', ['new@example.org'])).resolves.toEqual([])
    const sameSubject = await Promise.all([link('new', newcomerEmail), link('new', newcomerEmail)])
    expect(sameSubject[0]?.id).toBe(sameSubject[1]?.id)
    expect(sameSubject.filter(row => row.created)).toHaveLength(1)
    await expect(pool.query('SELECT name, password_hash FROM core.users WHERE email = $1', ['new@example.org']))
      .resolves.toEqual([{ name: 'New User', password_hash: null }])
    await pool.query('UPDATE core.oidc_providers SET revision = 2, client_id = $2 WHERE id = $1', [providerId, 'different-client'])
    await expect(link('new', newcomerEmail)).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await expect(link('new', newcomerEmail, { ...attempt, providerRevision: '2' })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await pool.query("UPDATE core.users SET status = 'suspended' WHERE email = $1", ['new@example.org'])
    await pool.query("UPDATE core.oidc_providers SET revision = 3, client_id = 'wrongform' WHERE id = $1", [providerId])
    await expect(link('new', newcomerEmail, { ...attempt, providerRevision: '3' })).rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    await pool.query('UPDATE core.oidc_providers SET enabled = false WHERE id = $1', [providerId])
    await expect(link('disabled', { ...newcomerEmail, email: 'disabled@example.org' }, { ...attempt, providerRevision: '3' }))
      .rejects.toMatchObject({ code: 'auth.invalid_credentials' })
    const saved = await pool.query("SELECT subject, data FROM core.auth_identities WHERE provider = 'oidc'")
    expect(saved).toHaveLength(2)
    for (const row of saved) {
      expect(row.subject).toMatch(/^[a-f0-9]{64}$/u)
      expect(row.data).toEqual({})
    }
  })
})
