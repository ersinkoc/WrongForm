import { createHash } from 'node:crypto'
import { createOidcLoginStates, createOpaqueToken, digestOpaqueToken, newId, oidcStateTenant, runCoreMigrations, SecretKeyRing } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('binds OIDC browser proofs to their scope and commits the first successful claim', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('oidc-test','OIDC test','{}')")
    await pool.query(`
      INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
        ($1,'oidc-test-first','First scope','active','oidc-test'), ($2,'oidc-test-second','Second scope','active','oidc-test')
    `, [tenantId, otherTenant])
    const database = identityDatabase(pool)
    const keys = new SecretKeyRing(1, [{ version: 1, key: Buffer.alloc(32, 109) }])
    const flows = createOidcLoginStates(database, keys)
    const binding = { tenantId, providerId: newId('oid'), providerRevision: '1' }
    const returnTo = '/admin/forms?from=sign-in'
    const denied = { code: 'auth.invalid_oidc_state' }
    await expect(flows.issue({ ...binding, returnTo: 'https://other.example.test/admin' })).rejects.toThrow()
    await expect(flows.issue({ ...binding, returnTo: '/admin/../landing' })).rejects.toThrow()
    const first = await flows.issue({ ...binding, returnTo })
    const second = await flows.issue({ ...binding, returnTo })
    expect(oidcStateTenant(first.state)).toBe(tenantId)
    expect(first.state).not.toBe(second.state)
    expect(first.nonce).not.toBe(second.nonce)
    expect(first.browserProof).not.toBe(second.browserProof)
    expect(first.codeChallenge).not.toBe(second.codeChallenge)
    const stateHash = digestOpaqueToken(first.state)
    expect(await database.withTenant(otherTenant, tx => tx.query('SELECT state_hash FROM core.oidc_login_states WHERE state_hash = $1', [stateHash])))
      .toEqual([])
    await expect(flows.consume({ ...binding, tenantId: otherTenant }, first.state, first.browserProof)).rejects.toMatchObject(denied)
    await expect(flows.consume({ ...binding, providerId: newId('oid') }, first.state, first.browserProof)).rejects.toMatchObject(denied)
    await expect(flows.consume({ ...binding, providerRevision: '2' }, first.state, first.browserProof)).rejects.toMatchObject(denied)
    await expect(flows.consume(binding, first.state, second.browserProof)).rejects.toMatchObject(denied)
    const racing = await Promise.allSettled(Array.from({ length: 5 }, () => flows.consume(binding, first.state, first.browserProof)))
    const accepted = racing.filter(result => result.status === 'fulfilled')
    expect(accepted).toHaveLength(1)
    const result = accepted[0]?.value ?? expect.unreachable('Expected one valid proof')
    expect(result).toMatchObject({ nonce: first.nonce, returnTo })
    expect(createHash('sha256').update(result.codeVerifier).digest('base64url')).toBe(first.codeChallenge)
    expect(await pool.query('SELECT state_hash, browser_hash, verifier, consumed_at FROM core.oidc_login_states WHERE tenant_id = $1 AND state_hash = $2',
      [tenantId, stateHash])).toEqual([{ state_hash: stateHash, browser_hash: digestOpaqueToken(first.browserProof),
      verifier: expect.any(Uint8Array), consumed_at: expect.any(Date) }])
    const [persisted] = await pool.query('SELECT verifier FROM core.oidc_login_states WHERE tenant_id = $1 AND state_hash = $2', [tenantId, stateHash])
    expect(persisted?.verifier).not.toEqual(Buffer.from(result.codeVerifier))
    await expect(flows.consume(binding, first.state, first.browserProof)).rejects.toMatchObject(denied)

    await pool.query(`
      UPDATE core.oidc_login_states SET created_at = statement_timestamp() - INTERVAL '10 minutes',
        expires_at = statement_timestamp() - INTERVAL '5 minutes'
      WHERE tenant_id = $1 AND state_hash = $2
    `, [tenantId, digestOpaqueToken(second.state)])
    await expect(flows.consume(binding, second.state, second.browserProof)).rejects.toMatchObject(denied)
    await expect(flows.consume(binding, first.state, createOpaqueToken())).rejects.toMatchObject(denied)
    await pool.query("UPDATE core.tenants SET status = 'suspended' WHERE id = $1", [tenantId])
    await expect(flows.issue({ ...binding, returnTo })).rejects.toMatchObject(denied)
  })
})
