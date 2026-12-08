import { newId, runCoreMigrations } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { identityDatabase } from './identity-test-fixture.js'
import { withTestDatabase } from './test-database.js'

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('keeps SAML portal approval records private and unique per provider', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const tenantId = newId('tnt')
    const otherTenantId = newId('tnt')
    const providerId = newId('sam')
    await pool.query("INSERT INTO core.plans (id, name, limits) VALUES ('saml-fixture','SAML fixture','{}')")
    await pool.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id) VALUES
      ($1,'portal-owner','First','active','saml-fixture'), ($2,'portal-neighbor','Second','active','saml-fixture')`, [tenantId, otherTenantId])
    await pool.query(`INSERT INTO core.saml_providers (id, tenant_id, name, idp_entity_id, entry_point, certificates, email_attribute, claim_mapping, enabled)
      VALUES ($1,$2,'SAML fixture','urn:fixture:idp','https://fixture.example.test/saml',ARRAY['fixture certificate'],'mail','{}',true)`, [providerId, tenantId])

    const db = identityDatabase(pool)
    await expect(db.withTenant(tenantId, tx => tx.query('SELECT portal_login_enabled FROM core.saml_providers WHERE tenant_id = $1 AND id = $2',
      [tenantId, providerId]))).resolves.toEqual([{ portal_login_enabled: false }])
    await db.withTenant(tenantId, tx => tx.query('UPDATE core.saml_providers SET portal_login_enabled = true WHERE tenant_id = $1 AND id = $2',
      [tenantId, providerId]))
    const assertion = '1'.repeat(64)
    const proof = '2'.repeat(64)
    const browser = '3'.repeat(64)
    const insert = (scope: string, owner: string, approval = proof, minutes = 4) => db.withTenant(scope, tx => tx.query(`
      INSERT INTO core.saml_portal_approvals
        (tenant_id, provider_id, provider_revision, assertion_hash, approval_hash, browser_hash, expires_at)
      VALUES ($1,$2,1,$3,$4,$5,statement_timestamp() + $6::int * INTERVAL '1 minute') RETURNING assertion_hash
    `, [owner, providerId, assertion, approval, browser, minutes]))
    await expect(insert(otherTenantId, tenantId)).rejects.toMatchObject({ code: '42501' })
    await expect(insert(otherTenantId, otherTenantId)).rejects.toMatchObject({ code: '23503' })
    await expect(insert(tenantId, tenantId, proof, 6)).rejects.toMatchObject({ code: '23514' })
    await expect(insert(tenantId, tenantId)).resolves.toEqual([{ assertion_hash: assertion }])
    await expect(insert(tenantId, tenantId, '4'.repeat(64))).rejects.toMatchObject({ code: '23505' })
    const list = (scope: string) => db.withTenant(scope, tx => tx.query('SELECT * FROM core.saml_portal_approvals'))
    await expect(list(otherTenantId)).resolves.toEqual([])
    await expect(list(tenantId)).resolves.toEqual([{
      tenant_id: tenantId, provider_id: providerId, provider_revision: expect.anything(),
      assertion_hash: assertion, approval_hash: proof, browser_hash: browser, created_at: expect.any(Date), expires_at: expect.any(Date), consumed_at: null,
    }])
    await expect(db.withTenant(tenantId, tx => tx.query('UPDATE core.saml_portal_approvals SET browser_hash = $2 WHERE tenant_id = $1',
      [tenantId, '5'.repeat(64)]))).rejects.toMatchObject({ code: '42501' })
  })
})
