import { expect, test, vi } from 'vitest'
import { newId } from '../ids.js'
import { createDatabasePools } from './pools.js'
import type { DatabaseDriver, DatabasePool, SqlExecutor } from './pools.js'
import type { PlatformOperation } from './platform.js'

const configuration = {
  url: 'postgres://wrongform_app@localhost/wrongform',
  platformUrl: 'postgres://wrongform_platform@localhost/wrongform',
  poolSize: 3,
}

function role(roleName: string) {
  return {
    role_name: roleName, login_role: roleName, database_name: 'wrongform',
    bypass: roleName === 'wrongform_platform',
    superuser: false, inherits: false, creates_roles: false, creates_databases: false,
    replication: false, can_login: true, has_membership: false,
  }
}

function fixture(appIdentity = role('wrongform_app'), platformIdentity = role('wrongform_platform')) {
  function fake(identity: ReturnType<typeof role>) {
    const close = vi.fn(async () => {})
    const query = vi.fn(async () => [identity])
    const transactionQuery = vi.fn<SqlExecutor['query']>(async () => [])
    const transaction = vi.fn()
    const pool: DatabasePool = {
      close, query,
      transaction(callback) {
        transaction()
        return callback({ query: transactionQuery })
      },
    }
    return { close, query, transaction, transactionQuery, pool }
  }
  const app = fake(appIdentity)
  const platform = fake(platformIdentity)
  const driver = vi.fn<DatabaseDriver>(options => options.url === configuration.url ? app.pool : platform.pool)
  return { app, platform, driver }
}

test('opens separate roles and binds the tenant only inside its transaction', async () => {
  const { app, platform, driver } = fixture()
  const db = await createDatabasePools(configuration, driver)
  const tenant = newId('tnt')
  const executor = await db.withTenant(tenant, async sql => {
    await sql.query('SELECT id FROM core.tenants WHERE id = $1', [tenant])
    return sql
  })
  expect(driver.mock.calls).toEqual([
    [{ url: configuration.url, max: 3 }], [{ url: configuration.platformUrl, max: 3 }],
  ])
  expect(app.transactionQuery.mock.calls).toEqual([
    ["SELECT set_config('app.tenant_id', $1, true)", [tenant]],
    ['SELECT id FROM core.tenants WHERE id = $1', [tenant]],
  ])
  expect(platform.transaction).not.toHaveBeenCalled()
  await expect(executor.query('SELECT 1')).rejects.toMatchObject({ code: 'db.transaction_closed' })
  await db.close()
  await db.close()
  expect(app.close).toHaveBeenCalledTimes(1)
  expect(platform.close).toHaveBeenCalledTimes(1)
  await expect(db.withTenant(tenant, async () => {})).rejects.toMatchObject({ code: 'db.closed' })
})

test('invalidates nested executors at savepoint exit and blocks savepoints after transaction exit', async () => {
  const { app, driver } = fixture()
  app.pool.transaction = run => run({
    query: app.transactionQuery,
    savepoint: nested => nested({ query: app.transactionQuery }),
  })
  const db = await createDatabasePools(configuration, driver)
  try {
    const outer = await db.withTenant(newId('tnt'), async tx => {
      const nested = await tx.savepoint?.(async scope => {
        await scope.query('SELECT 1')
        return scope
      })
      expect(nested).toBeDefined()
      await expect(nested?.query('SELECT 2')).rejects.toMatchObject({ code: 'db.transaction_closed' })
      return tx
    })
    await expect(outer.savepoint?.(async () => undefined)).rejects.toMatchObject({ code: 'db.transaction_closed' })
  } finally {
    await db.close()
  }
})

test('rejects invalid tenant and platform scopes before acquiring a transaction', async () => {
  const { app, platform, driver } = fixture()
  const db = await createDatabasePools(configuration, driver)
  try {
    await expect(db.withTenant('', async () => {})).rejects.toMatchObject({ code: 'validation.tenant_id' })
    await expect(db.withPlatform('plugin-raw' as PlatformOperation, async () => {})).rejects.toMatchObject({
      code: 'db.platform_forbidden',
    })
    expect(app.transaction).not.toHaveBeenCalled()
    expect(platform.transaction).not.toHaveBeenCalled()
    await db.withPlatform('identity', async sql => sql.query('SELECT id FROM core.users WHERE id = $1', ['usr_demo']))
    expect(platform.transactionQuery).toHaveBeenCalledWith('SELECT id FROM core.users WHERE id = $1', ['usr_demo'])
  } finally {
    await db.close()
  }
})

test.each([
  [{ ...role('wrongform_app'), bypass: true }, role('wrongform_platform')],
  [{ ...role('wrongform_app'), login_role: 'postgres' }, role('wrongform_platform')],
  [{ ...role('wrongform_app'), has_membership: true }, role('wrongform_platform')],
  [role('wrongform_app'), { ...role('wrongform_platform'), superuser: true }],
] as const)('rejects incorrect database role attributes and closes opened connections', async (appIdentity, platformIdentity) => {
  const { app, platform, driver } = fixture(appIdentity, platformIdentity)
  await expect(createDatabasePools(configuration, driver)).rejects.toMatchObject({ code: 'db.role_mismatch' })
  expect(app.close).toHaveBeenCalledOnce()
  expect(platform.close).toHaveBeenCalledOnce()
})

test('requires both configured connections to refer to the same database name', async () => {
  const { driver } = fixture(role('wrongform_app'), { ...role('wrongform_platform'), database_name: 'different' })
  await expect(createDatabasePools(configuration, driver)).rejects.toMatchObject({ code: 'db.database_mismatch' })
})

test('supports an application-only pool and closes transaction access even if the callback rejects', async () => {
  const { app, driver } = fixture()
  const db = await createDatabasePools({ url: configuration.url, poolSize: 1 }, driver)
  await expect(db.withPlatform('identity', async () => {})).rejects.toMatchObject({ code: 'db.platform_unavailable' })
  const issue = new Error('cannot commit')
  let executor: SqlExecutor | undefined
  await expect(db.withTenant(newId('tnt'), async sql => {
    executor = sql
    throw issue
  })).rejects.toBe(issue)
  await expect(executor?.query('SELECT 1')).rejects.toMatchObject({ code: 'db.transaction_closed' })
  await db.close()
  expect(app.close).toHaveBeenCalledOnce()
})

test('sets read-only repeatable isolation before the first tenant snapshot query', async () => {
  const { app, driver } = fixture()
  const db = await createDatabasePools(configuration, driver)
  const tenant = newId('tnt')
  try {
    await db.withTenant(tenant, sql => sql.query('SELECT 1'), { snapshot: true })
    expect(app.transactionQuery.mock.calls).toEqual([
      ['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', undefined],
      ["SELECT set_config('app.tenant_id', $1, true)", [tenant]],
      ['SELECT 1', undefined],
    ])
  } finally { await db.close() }
})
