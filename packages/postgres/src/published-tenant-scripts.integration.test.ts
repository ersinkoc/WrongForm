import { createHash } from 'node:crypto'
import { newId, runCoreMigrations } from '@wrongform/kernel'
import { readPublishedTenantScripts } from '@wrongform/server'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const hash = (source: string) => createHash('sha256').update(source).digest('hex')

test.runIf(process.env.WRONGFORM_DATABASE_TESTS === '1')('resolves an original validator and function with the same name without crossing their kinds or organization', async () => {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, Buffer.alloc(32, 81))
    const foreign = newId('tnt')
    await pool.query(`INSERT INTO core.tenants (id, slug, name, plan_id, status) VALUES ($1,'other-script-lock','Other','realtime-test','active')`, [foreign])
    const functionId = newId('tsc')
    const validatorId = newId('tsc')
    const otherId = newId('tsc')
    const functionSource = 'export default () => "label"'
    const validatorSource = 'export default ({ value }) => value === "label"'
    const newerSource = 'export default () => false'
    const createVersion = (tenant: string, id: string, version: number, source: string) => pool.query(`
      INSERT INTO core.tenant_script_versions (tenant_id, script_id, version, source, source_hash, created_by)
      SELECT tenant_id, id, $3, $4, $5, created_by FROM core.tenant_scripts WHERE tenant_id = $1 AND id = $2
    `, [tenant, id, version, source, hash(source)])
    for (const [tenant, id, kind, source] of [[tenantId, functionId, 'function', functionSource], [tenantId, validatorId, 'validator', validatorSource],
      [foreign, otherId, 'validator', validatorSource]] as const) {
      await pool.query(`INSERT INTO core.tenant_scripts (id, tenant_id, kind, name, created_by)
        SELECT $3, $4, $5, 'label', created_by FROM core.forms WHERE tenant_id = $1 AND id = $2`, [tenantId, formId, id, tenant, kind])
      await createVersion(tenant, id, 1, source)
      await createVersion(tenant, id, 2, newerSource)
      await pool.query("UPDATE core.tenant_scripts SET status = 'active', active_version = 2 WHERE tenant_id = $1 AND id = $2", [tenant, id])
    }
    const functionLock = { id: functionId, version: 1, sourceHash: hash(functionSource) }
    const validatorLock = { id: validatorId, version: 1, sourceHash: hash(validatorSource) }
    const read = (input?: Readonly<Record<string, unknown>>) => database.withTenant(tenantId, tx => readPublishedTenantScripts(tx, tenantId, input))
    const functions = [{ name: 'label', source: functionSource }]
    const validators = [{ name: 'label', source: validatorSource }]
    await expect(read()).resolves.toEqual({ functions: [], validators: [] })
    await expect(read({ 'tenant.label': functionLock })).resolves.toEqual({ functions, validators: [] })
    await expect(read({ 'tenant.label': functionLock, 'tenant/label': validatorLock })).resolves.toEqual({ functions, validators })
    for (const wrong of [functionLock, { ...validatorLock, id: otherId }, { ...validatorLock, version: 2 },
      { ...validatorLock, sourceHash: hash(functionSource) }]) {
      await expect(read({ 'tenant/label': wrong })).rejects.toMatchObject({ code: 'plugin.unavailable' })
    }
  })
}, 20_000)
