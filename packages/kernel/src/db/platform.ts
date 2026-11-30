import { v } from '@oxog/vld'
import { WfError } from '../errors.js'
import { scopedTransaction } from './tenant.js'
import type { DatabasePool, SqlExecutor } from './pools.js'

const operationSchema = v.enum(['identity', 'tenancy', 'plugins', 'migrations', 'jobs', 'outbox', 'audit', 'rateLimit'])
export type PlatformOperation = v.infer<typeof operationSchema>

export async function withPlatform<Value>(
  pool: DatabasePool | undefined,
  operation: PlatformOperation,
  run: (sql: SqlExecutor) => Promise<Value>,
): Promise<Value> {
  if (!operationSchema.safeParse(operation).success) {
    throw new WfError('db.platform_forbidden', 'The platform operation is not allowed')
  }
  if (!pool) throw new WfError('db.platform_unavailable', 'The platform database pool is not configured')
  return scopedTransaction(pool, run)
}
