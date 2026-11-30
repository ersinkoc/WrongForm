import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import type { DatabasePool, SqlExecutor } from './pools.js'

const tenantIdSchema = v.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/)

export function scopedTransaction<Value>(
  pool: DatabasePool,
  run: (sql: SqlExecutor) => Promise<Value>,
): Promise<Value> {
  return pool.transaction(async sql => {
    let active = true
    try {
      return await run(Object.freeze({
        async query(statement, parameters) {
          if (!active) throw new WfError('db.transaction_closed', 'The database transaction has ended')
          return sql.query(statement, parameters)
        },
      } satisfies SqlExecutor))
    } finally {
      active = false
    }
  })
}

export async function withTenant<Value>(
  pool: DatabasePool,
  tenantId: string,
  run: (sql: SqlExecutor) => Promise<Value>,
): Promise<Value> {
  if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
  return scopedTransaction(pool, async sql => {
    await sql.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
    return run(sql)
  })
}
