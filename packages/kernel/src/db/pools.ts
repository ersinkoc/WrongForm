import { randomBytes } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import { withPlatform } from './platform.js'
import type { PlatformOperation } from './platform.js'
import { tenantIdSchema, withTenant } from './tenant.js'

export type SqlParameter = null | boolean | number | bigint | string | Date | Uint8Array
  | readonly SqlParameter[] | Readonly<Record<string, unknown>>
export type SqlRow = Readonly<Record<string, unknown>>

export interface SqlExecutor {
  query(statement: string, parameters?: readonly SqlParameter[]): Promise<readonly SqlRow[]>
  savepoint?<Value>(run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
}

export interface DatabasePool extends SqlExecutor {
  transaction<Value>(run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  close(): Promise<void>
}

export async function databaseIdentity<T>(locked: SqlExecutor, verify: (matches: (sql: SqlExecutor) => Promise<boolean>) => Promise<T>): Promise<T> {
  // Transaction advisory locks are scoped to a PostgreSQL database.
  const key = randomBytes(8).readBigInt64BE()
  await locked.query('SELECT pg_catalog.pg_advisory_xact_lock($1::bigint)', [key])
  return verify(async sql => {
    const [row] = await sql.query('SELECT NOT pg_catalog.pg_try_advisory_xact_lock($1::bigint) AS matches', [key])
    return row?.matches === true
  })
}

export interface DriverPoolOptions {
  readonly url: string
  readonly max: number
  readonly connectTimeoutSeconds?: number
}

export type DatabaseDriver = (options: DriverPoolOptions) => DatabasePool

export const databasePoolSchema = v.strictObject({
  url: v.string().min(1),
  platformUrl: v.string().min(1).optional(),
  readUrl: v.string().min(1).optional(),
  poolSize: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})

export type DatabasePoolConfig = v.infer<typeof databasePoolSchema>

export interface TenantTransactionOptions {
  readonly snapshot?: true
}

interface ReplicaReadOptions {
  readonly primary?: SqlExecutor
  readonly requireCurrent?: true
}

export interface DatabasePools {
  withTenant<Value>(tenantId: string, run: (sql: SqlExecutor) => Promise<Value>, options?: TenantTransactionOptions): Promise<Value>
  withTenantReplica?<Value>(tenantId: string, run: (sql: SqlExecutor) => Promise<Value>, options?: ReplicaReadOptions): Promise<{ value: Value } | null>
  withPlatform<Value>(operation: PlatformOperation, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  close(): Promise<void>
}

const roleSchema = v.strictObject({
  role_name: v.string(),
  login_role: v.string(),
  database_name: v.string(),
  bypass: v.boolean(),
  superuser: v.boolean(),
  inherits: v.boolean(),
  creates_roles: v.boolean(),
  creates_databases: v.boolean(),
  replication: v.boolean(),
  can_login: v.boolean(),
  has_membership: v.boolean(),
})

async function verifyRole(pool: SqlExecutor, roleName: 'wrongform_app' | 'wrongform_platform'): Promise<string> {
  const [identity] = await pool.query(`
    SELECT current_user::text AS role_name, session_user::text AS login_role, current_database() AS database_name,
           r.rolbypassrls AS bypass, r.rolsuper AS superuser, r.rolinherit AS inherits,
           r.rolcreaterole AS creates_roles, r.rolcreatedb AS creates_databases, r.rolreplication AS replication,
           r.rolcanlogin AS can_login,
           EXISTS (SELECT FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid) AS has_membership
    FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
  `)
  const role = roleSchema.safeParse(identity)
  if (!role.success || role.data.role_name !== roleName || role.data.login_role !== roleName ||
       role.data.bypass !== (roleName === 'wrongform_platform') || !role.data.can_login ||
       role.data.superuser || role.data.inherits || role.data.creates_roles ||
       role.data.creates_databases || role.data.replication || role.data.has_membership) {
    throw new WfError('db.role_mismatch', `Database pool requires a direct ${roleName} connection with its configured role privileges`)
  }
  return role.data.database_name
}

const primaryPosition = v.strictObject({ cluster: v.string(), position: v.string().regex(/^[A-F0-9]{1,8}\/[A-F0-9]{1,8}$/u), sampled_at: v.string() })
const connectionErrors = new Set([
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_DESTROYED', 'CONNECTION_ENDED',
  'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ETIMEDOUT',
  '28P01', '28000', '3D000', '57P01', '57P02', '57P03', '40001',
])

function interruptedReplica(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error) || typeof error.code !== 'string') return false
  return error.code.startsWith('08') || connectionErrors.has(error.code)
}

class ReplicaNotCurrent extends Error {}

function replicaReader(app: DatabasePool, replica: DatabasePool, databaseName: string): NonNullable<DatabasePools['withTenantReplica']> {
  return async (tenantId, run, { primary = app, requireCurrent } = {}) => {
    if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
    const [position] = await primary.query(`
      SELECT system_identifier::text AS cluster,
             CASE WHEN NOT pg_is_in_recovery() THEN pg_current_wal_insert_lsn()::text END AS position,
             clock_timestamp()::text AS sampled_at
      FROM pg_control_system()
    `)
    const reference = primaryPosition.safeParse(position)
    if (!reference.success) return null
    try {
      return await withTenant(replica, tenantId, async sql => {
        try {
          if (await verifyRole(sql, 'wrongform_app') !== databaseName) return null
        } catch (error) {
          if (error instanceof WfError && error.code === 'db.role_mismatch') return null
          throw error
        }
        const [status] = await sql.query(`
          SELECT pg_is_in_recovery() AND system_identifier::text = $1 AND (
            pg_last_wal_replay_lsn() >= $2::pg_lsn OR
            pg_last_xact_replay_timestamp() >= $3::timestamptz - interval '10 seconds'
          ) AS ready FROM pg_control_system()
        `, [reference.data.cluster, reference.data.position, reference.data.sampled_at])
        return status?.ready === true ? { value: await run(sql) } : null
      }, { snapshot: true }, requireCurrent ? async sql => {
        // WAIT takes a literal. The primary's WAL address has already been validated as a PostgreSQL LSN.
        const [wait] = await sql.query(`WAIT FOR LSN '${reference.data.position}' WITH (TIMEOUT '50ms', NO_THROW)`)
        if (wait?.status !== 'success') throw new ReplicaNotCurrent()
      } : undefined)
    } catch (error) {
      if (error instanceof ReplicaNotCurrent || interruptedReplica(error)) return null
      throw error
    }
  }
}

async function closePools(pools: readonly DatabasePool[]): Promise<void> {
  const results = await Promise.allSettled(pools.map(async pool => pool.close()))
  const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
  if (errors.length) throw new AggregateError(errors, 'Database pool shutdown failed')
}

export async function createDatabasePools(config: DatabasePoolConfig, driver: DatabaseDriver): Promise<DatabasePools> {
  const { url, platformUrl, readUrl, poolSize: max } = databasePoolSchema.parse(config)
  const opened: DatabasePool[] = []
  try {
    const app = driver({ url, max })
    opened.push(app)
    const platform = platformUrl === undefined ? undefined : driver({ url: platformUrl, max })
    if (platform) opened.push(platform)

    const appDatabase = await verifyRole(app, 'wrongform_app')
    if (platform) {
      const platformDatabase = await verifyRole(platform, 'wrongform_platform')
      if (platformDatabase !== appDatabase || !await app.transaction(tx => databaseIdentity(tx, matches => platform.transaction(matches)))) {
        throw new WfError('db.database_mismatch', 'The application and platform pools must use the same database')
      }
    }
    const replica = readUrl === undefined ? undefined : driver({ url: readUrl, max, connectTimeoutSeconds: 1 })
    if (replica) opened.push(replica)
    const readReplica = replica && replicaReader(app, replica, appDatabase)

    let closed: Promise<void> | undefined
    function requireOpen() {
      if (closed) throw new WfError('db.closed', 'The database pools are closed')
    }
    return {
      async withTenant(tenantId, run, options) {
        requireOpen()
        return withTenant(app, tenantId, run, options)
      },
      ...(readReplica && { withTenantReplica: async (tenantId, run, options) => {
        requireOpen()
        return readReplica(tenantId, run, options)
      } }),
      async withPlatform(operation, run) {
        requireOpen()
        return withPlatform(platform, operation, run)
      },
      close() { return closed ??= closePools(opened) },
    }
  } catch (error) {
    try {
      await closePools(opened)
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'Database pool startup and cleanup failed', { cause: cleanup })
    }
    throw error
  }
}
