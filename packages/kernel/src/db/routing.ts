import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import type { WrongformConfig } from '../config/schema.js'
import { WfError } from '../errors.js'
import { createDatabasePools } from './pools.js'
import type { DatabaseDriver, DatabasePool, DatabasePools, SqlExecutor } from './pools.js'
import { tenantIdSchema } from './tenant.js'

export const databaseTargetRefSchema = v.string().regex(/^[a-z][a-z0-9-]{0,62}$/u)
const dedicatedPrefix = 'dedicated:'
const probeTenant = 'tnt_00000000000000000000000000'

async function databaseIdentity<T>(locked: SqlExecutor, verify: (matches: (sql: SqlExecutor) => Promise<boolean>) => Promise<T>): Promise<T> {
  // Advisory transaction locks are scoped to a PostgreSQL database, independent of how each host was addressed.
  const key = randomBytes(8).readBigInt64BE()
  await locked.query('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)', [key])
  return verify(async sql => {
    const [row] = await sql.query('SELECT NOT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS matches', [key])
    return row?.matches === true
  })
}

export async function verifyDatabaseTarget(installation: DatabasePool, runtime: DatabasePools): Promise<void> {
  await installation.transaction(tx => databaseIdentity(tx, async matches => {
    if (!await runtime.withPlatform('migrations', matches) || !await runtime.withTenant(probeTenant, matches)) {
      throw new WfError('db.database_mismatch', 'The installation, application and platform connections must use the same database')
    }
  }))
}

export async function inspectTenantDatabaseTarget(primary: DatabasePools, tenantId: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver) {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  const record = await primary.withPlatform('tenancy', async tx => {
    const [row] = await tx.query('SELECT db_target FROM core.tenants WHERE id = $1', [tenantId])
    return row
  })
  if (!record) throw new WfError('tenant.not_found', 'The tenant was not found')
  if (record.db_target === 'shared') return { tenantId, target: 'shared' } as const
  const target = record.db_target
  if (typeof target !== 'string' || !target.startsWith(dedicatedPrefix)) {
    throw new WfError('db.tenant_target_invalid', 'The tenant database target is invalid')
  }
  const reference = target.slice(dedicatedPrefix.length)
  return withDedicatedDatabaseTarget(primary, reference, targets, driver,
    async () => ({ tenantId, target: 'dedicated', reference }) as const)
}

export async function withDedicatedDatabaseTarget<T>(primary: DatabasePools, reference: string,
  targets: WrongformConfig['databaseTargets'], driver: DatabaseDriver,
  run: (installation: DatabasePool, database: DatabasePools) => Promise<T>): Promise<T> {
  if (!databaseTargetRefSchema.safeParse(reference).success) {
    throw new WfError('db.tenant_target_invalid', 'The tenant database target is invalid')
  }
  const connection = targets && Object.hasOwn(targets, reference) ? targets[reference] : undefined
  if (!connection) throw new WfError('db.tenant_target_unconfigured', 'The tenant database target is not configured')

  const { installationUrl, ...runtime } = connection
  const installation = driver({ url: installationUrl, max: 1 })
  let dedicated: DatabasePools | undefined
  try {
    const pools = await createDatabasePools(runtime, driver)
    dedicated = pools
    await verifyDatabaseTarget(installation, pools)
    await primary.withPlatform('tenancy', tx => databaseIdentity(tx, async matches => {
      if (await pools.withTenant(probeTenant, matches)) {
        throw new WfError('db.tenant_target_shared', 'The dedicated tenant target must use a different database')
      }
    }))
    return await run(installation, pools)
  } finally {
    try { await dedicated?.close() } finally { await installation.close() }
  }
}
