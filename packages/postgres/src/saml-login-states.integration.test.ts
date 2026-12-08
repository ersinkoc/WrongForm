import { createSamlLoginStates, newId, newSamlBrowserState, runCoreMigrations, samlStateTenant } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('consumes only the exact organization SAML sign-in once', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenant = newId('tnt')
    const providerId = newId('sam')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('saml-fixture','SAML fixture','{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
      ($1,'saml-fixture','First','active','saml-fixture'), ($2,'other-saml-fixture','Second','active','saml-fixture')`, [tenantId, otherTenant])
    await pool.query(`INSERT INTO core.saml_providers (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, claim_mapping, enabled)
      VALUES ($1,$2,'SAML fixture','urn:fixture:idp','https://fixture.example.test/saml',ARRAY['fixture certificate'],'mail','{}',true)`, [providerId, tenantId])
    const states = createSamlLoginStates(identityDatabase(pool))
    const binding = { tenantId, providerId, providerRevision: '1' }
    const request = { ...binding, requestId: '_wf_' + 'a'.repeat(32), returnTo: '/admin/forms' }
    const browser = newSamlBrowserState(tenantId)
    const stranger = newSamlBrowserState(tenantId)
    expect(samlStateTenant(browser.relayState)).toBe(tenantId)
    await expect(states.bind(request, browser)).resolves.toBe(true)
    await expect(states.bind(request, browser)).resolves.toBe(false)
    await expect(states.consume({ ...binding, tenantId: otherTenant }, browser)).rejects.toMatchObject({ code: 'auth.invalid_saml_state' })
    await expect(states.consume(binding, { ...browser, browserProof: stranger.browserProof })).resolves.toBeNull()
    const [first, second] = await Promise.all([states.consume(binding, browser), states.consume(binding, browser)])
    expect([first, second].filter(Boolean)).toEqual([{ startedAt: expect.any(Date), requestId: request.requestId, returnTo: '/admin/forms' }])
    const [record] = await pool.query('SELECT state_hash, browser_hash FROM core.saml_login_states WHERE tenant_id = $1', [tenantId])
    expect(record?.state_hash).toMatch(/^[a-f0-9]{64}$/u)
    expect(record?.browser_hash).toMatch(/^[a-f0-9]{64}$/u)
    expect(JSON.stringify(record)).not.toContain(browser.browserProof)
    expect(JSON.stringify(record)).not.toContain(browser.relayState)

    const changed = newSamlBrowserState(tenantId)
    await expect(states.bind(request, changed)).resolves.toBe(true)
    await pool.query('UPDATE core.saml_providers SET revision = 2 WHERE tenant_id = $1 AND id = $2', [tenantId, providerId])
    await expect(states.consume(binding, changed)).resolves.toBeNull()
    await expect(states.consume({ ...binding, providerRevision: '2' }, changed)).resolves.toBeNull()
    await expect(states.bind(request, stranger)).resolves.toBe(false)

    await expect(states.bind({ ...request, providerRevision: '2' }, stranger)).resolves.toBe(true)
    await pool.query(`UPDATE core.saml_login_states SET created_at = statement_timestamp() - INTERVAL '10 minutes',
      expires_at = statement_timestamp() - INTERVAL '5 minutes' WHERE tenant_id = $1 AND consumed_at IS NULL`, [tenantId])
    await expect(states.consume({ ...binding, providerRevision: '2' }, stranger)).resolves.toBeNull()
  })
})
