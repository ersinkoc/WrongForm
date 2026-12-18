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
const readUrl = 'postgres://wrongform_app@standby/wrongform'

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
    const query = vi.fn<SqlExecutor['query']>(async () => [identity])
    const transactionQuery = vi.fn<SqlExecutor['query']>(async statement =>
      statement.includes('pg_try_advisory_xact_lock') ? [{ matches: true }] : [])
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
  const replica = fake(role('wrongform_app'))
  const driver = vi.fn<DatabaseDriver>(options => options.url === configuration.url ? app.pool
    : options.url === readUrl ? replica.pool : platform.pool)
  return { app, platform, replica, driver }
}

test('opens separate roles and binds the tenant only inside its transaction', async () => {
  const { app, platform, driver } = fixture()
  const db = await createDatabasePools(configuration, driver)
  const [probe] = app.transactionQuery.mock.calls
  expect(probe).toEqual(['SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)', [expect.any(BigInt)]])
  expect(platform.transactionQuery.mock.calls).toEqual([
    ['SELECT NOT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS matches', probe?.[1]],
  ])
  app.transactionQuery.mockClear()
  platform.transaction.mockClear()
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
  app.transaction.mockClear()
  platform.transaction.mockClear()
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

test('closes both pools when matching database names do not share the startup lock', async () => {
  const { app, platform, driver } = fixture()
  platform.transactionQuery.mockResolvedValueOnce([{ matches: false }])
  await expect(createDatabasePools(configuration, driver)).rejects.toMatchObject({ code: 'db.database_mismatch' })
  expect(app.close).toHaveBeenCalledOnce()
  expect(platform.close).toHaveBeenCalledOnce()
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
  app.transactionQuery.mockClear()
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

test('probes the matching standby within the tenant snapshot and keeps ordinary transactions on primary', async () => {
  const { app, replica, driver } = fixture()
  const primarySample = { cluster: '123', position: 'A/42', sampled_at: '2026-01-01 00:00:00+00' }
  const db = await createDatabasePools({ ...configuration, readUrl }, driver)
  const tenant = newId('tnt')
  try {
    app.query.mockResolvedValueOnce([primarySample])
    replica.transactionQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([role('wrongform_app')]).mockResolvedValueOnce([{ ready: true }])
    expect(await db.withTenantReplica?.(tenant, sql => sql.query('SELECT example'))).toEqual({ value: [] })
    expect(driver.mock.calls).toContainEqual([{ url: readUrl, max: 3, connectTimeoutSeconds: 1 }])
    expect(replica.transactionQuery.mock.calls).toEqual([
      ['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', undefined],
      ["SELECT set_config('app.tenant_id', $1, true)", [tenant]],
      [expect.stringContaining('pg_catalog.pg_roles'), undefined],
      [expect.stringContaining('pg_last_wal_replay_lsn'), ['123', 'A/42', primarySample.sampled_at]],
      ['SELECT example', undefined],
    ])
    await db.withTenant(tenant, sql => sql.query('SELECT primary'))
    expect(app.transactionQuery).toHaveBeenLastCalledWith('SELECT primary', undefined)
  } finally { await db.close() }
  expect(replica.close).toHaveBeenCalledOnce()
})

test.each([
  { ready: false }, { ready: null }, { ready: true, error: '40001' }, { ready: true, error: 'CONNECTION_CLOSED' },
])('returns an unavailable result for stale or interrupted replica reads', async ({ ready, error }) => {
  const { replica, driver } = fixture()
  const db = await createDatabasePools({ ...configuration, readUrl }, driver)
  const query = vi.fn<SqlExecutor['query']>(async () => [{ cluster: '123', position: 'A/42', sampled_at: '2026-01-01 00:00:00+00' }])
  replica.transactionQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([role('wrongform_app')]).mockResolvedValueOnce([{ ready }])
  const execute = vi.fn(async () => {
    throw Object.assign(new Error('interrupted'), { code: error })
  })
  try {
    await expect(db.withTenantReplica?.(newId('tnt'), execute, { primary: { query } })).resolves.toBeNull()
    expect(execute).toHaveBeenCalledTimes(ready ? 1 : 0)
  } finally { await db.close() }
})

test('propagates ordinary replica SQL errors and refuses invalid tenant or database role', async () => {
  const { app, replica, driver } = fixture()
  const db = await createDatabasePools({ ...configuration, readUrl }, driver)
  const tenant = newId('tnt')
  const primarySample = { cluster: '123', position: 'A/42', sampled_at: '2026-01-01 00:00:00+00' }
  try {
    const execute = vi.fn(async () => 'unused')
    await expect(db.withTenantReplica?.('', execute)).rejects.toMatchObject({ code: 'validation.tenant_id' })
    app.query.mockResolvedValueOnce([primarySample])
    replica.transactionQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([role('wrongform_platform')])
    await expect(db.withTenantReplica?.(tenant, execute)).resolves.toBeNull()
    expect(execute).not.toHaveBeenCalled()
    app.query.mockResolvedValueOnce([primarySample])
    replica.transactionQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([role('wrongform_app')]).mockResolvedValueOnce([{ ready: true }])
    const issue = Object.assign(new Error('query failed'), { code: '42703' })
    await expect(db.withTenantReplica?.(tenant, async () => { throw issue })).rejects.toBe(issue)
  } finally { await db.close() }
})

test.each(['success', 'timeout'] as const)('checks current WAL before the replica snapshot (%s)', async status => {
  const { app, replica, driver } = fixture()
  const db = await createDatabasePools({ ...configuration, readUrl }, driver)
  const tenant = newId('tnt')
  const run = vi.fn(async () => 'current response')
  try {
    app.query.mockResolvedValueOnce([{ cluster: '123', position: 'A/42', sampled_at: '2026-01-01 00:00:00+00' }])
    replica.transactionQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status }]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([role('wrongform_app')]).mockResolvedValueOnce([{ ready: true }])
    expect(await db.withTenantReplica?.(tenant, run, { requireCurrent: true }))
      .toEqual(status === 'success' ? { value: 'current response' } : null)
    expect(app.query).toHaveBeenLastCalledWith(expect.stringContaining('pg_current_wal_insert_lsn'))
    expect(replica.transactionQuery.mock.calls.slice(0, 2)).toEqual([
      ['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY', undefined],
      ["WAIT FOR LSN 'A/42' WITH (TIMEOUT '50ms', NO_THROW)", undefined],
    ])
    expect(run).toHaveBeenCalledTimes(status === 'success' ? 1 : 0)
  } finally { await db.close() }
})
