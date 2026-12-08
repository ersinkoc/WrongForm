import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { DatabasePool, SqlExecutor, TenantTransactionOptions } from './pools.js'

export const tenantIdSchema = v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/)

export function scopedTransaction<Value>(
  pool: DatabasePool,
  run: (sql: SqlExecutor) => Promise<Value>,
): Promise<Value> {
  return pool.transaction(sql => scopedExecutor(sql, run))
}

async function scopedExecutor<Value>(sql: SqlExecutor, run: (scope: SqlExecutor) => Promise<Value>): Promise<Value> {
  let active = true
  function requireActive() {
    if (!active) throw new WfError('db.transaction_closed', 'The database transaction has ended')
  }
  const scope: SqlExecutor = {
    async query(statement, parameters) {
      requireActive()
      return sql.query(statement, parameters)
    },
  }
  const savepoint = sql.savepoint
  if (savepoint) {
    scope.savepoint = async <Result>(callback: (nested: SqlExecutor) => Promise<Result>): Promise<Result> => {
      requireActive()
      return (savepoint<Result>).call(sql, nested => scopedExecutor(nested, callback))
    }
  }
  try {
    return await run(Object.freeze(scope))
  } finally {
    active = false
  }
}

export async function withTenant<Value>(
  pool: DatabasePool,
  tenantId: string,
  run: (sql: SqlExecutor) => Promise<Value>,
  options?: TenantTransactionOptions,
  beforeSnapshot?: (sql: SqlExecutor) => Promise<void>,
): Promise<Value> {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  return scopedTransaction(pool, async sql => {
    if (options?.snapshot) await sql.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    await beforeSnapshot?.(sql)
    await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    return run(sql)
  })
}
