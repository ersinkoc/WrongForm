import { expect, test, vi } from 'vitest'
import { newId } from '../ids.js'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor } from './pools.js'
import { inspectTenantDatabaseTarget } from './routing.js'

const tenantId = newId('tnt')

function connection(database: string) {
  return {
    installationUrl: `postgres://installer@localhost/${database}`,
    url: `postgres://wrongform_app@localhost/${database}`,
    platformUrl: `postgres://wrongform_platform@localhost/${database}`,
    poolSize: 1,
  }
}

function fixture(row: { db_target: unknown } | null = { db_target: 'dedicated:tenant-a' }) {
  let locked: string | undefined
  function transaction(database: string): SqlExecutor {
    return { async query(statement) {
      if (statement.includes('SELECT db_target')) return row ? [row] : []
      if (statement.includes('pg_try_advisory_xact_lock')) return [{ matches: locked === database }]
      if (statement.includes('pg_advisory_xact_lock')) locked = database
      return []
    } }
  }
  const primary: DatabasePools = {
    withTenant: async (_id, run) => run(transaction('primary')),
    withPlatform: async (_operation, run) => run(transaction('primary')),
    async close() {},
  }
  const closed: string[] = []
  const driver = vi.fn<DatabaseDriver>(({ url }) => {
    const target = new URL(url)
    const database = target.pathname.slice(1)
    const role = target.username
    const pool: DatabasePool = {
      async query() { return [{ role_name: role, login_role: role, database_name: database, bypass: role === 'wrongform_platform',
        superuser: false, inherits: false, creates_roles: false, creates_databases: false, replication: false, can_login: true,
        has_membership: false }] },
      transaction: async run => run(transaction(database)),
      async close() { closed.push(role) },
    }
    return pool
  })
  return { primary, driver, closed }
}

test('validates the tenant and its stored target before opening any dedicated pools', async () => {
  const { primary, driver } = fixture({ db_target: 'shared' })
  await expect(inspectTenantDatabaseTarget(primary, '', undefined, driver)).rejects.toMatchObject({ code: 'validation.tenant_id' })
  await expect(inspectTenantDatabaseTarget(primary, tenantId, undefined, driver)).resolves.toEqual({ tenantId, target: 'shared' })
  expect(driver).not.toHaveBeenCalled()
  const absent = fixture(null)
  await expect(inspectTenantDatabaseTarget(absent.primary, tenantId, undefined, absent.driver))
    .rejects.toMatchObject({ code: 'tenant.not_found' })
  const missing = fixture({ db_target: 'dedicated:Tenant-A' })
  await expect(inspectTenantDatabaseTarget(missing.primary, tenantId, undefined, missing.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_invalid' })
  const unconfigured = fixture()
  await expect(inspectTenantDatabaseTarget(unconfigured.primary, tenantId, {}, unconfigured.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_unconfigured' })
})

test('checks matching connections to a separate database and closes every pool', async () => {
  const { primary, driver, closed } = fixture()
  await expect(inspectTenantDatabaseTarget(primary, tenantId, { 'tenant-a': connection('dedicated') }, driver))
    .resolves.toEqual({ tenantId, target: 'dedicated', reference: 'tenant-a' })
  expect(closed.toSorted()).toEqual(['installer', 'wrongform_app', 'wrongform_platform'])
})

test('closes the destination pools when the reference points to the primary database or a mismatched installer', async () => {
  const shared = fixture()
  await expect(inspectTenantDatabaseTarget(shared.primary, tenantId, { 'tenant-a': connection('primary') }, shared.driver))
    .rejects.toMatchObject({ code: 'db.tenant_target_shared' })
  expect(shared.closed).toHaveLength(3)
  const mismatched = fixture()
  await expect(inspectTenantDatabaseTarget(mismatched.primary, tenantId, {
    'tenant-a': { ...connection('dedicated'), installationUrl: connection('primary').installationUrl },
  }, mismatched.driver)).rejects.toMatchObject({ code: 'db.database_mismatch' })
  expect(mismatched.closed).toHaveLength(3)
})
