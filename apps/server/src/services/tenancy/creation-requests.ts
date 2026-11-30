import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const storedResult = v.strictObject({ request_hash: v.string(), response: v.unknown() })
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export async function replayCreation<Body extends Record<string, unknown>>(
  sql: SqlExecutor, actorId: string, operation: 'plan.create' | 'tenant.create', key: string | null,
  input: readonly (string | number | null)[], schema: v.Schema<Body, unknown, unknown>, create: () => Promise<Body>,
): Promise<Body> {
  await sql.query(`
    DELETE FROM core.platform_creation_requests WHERE ctid IN (
      SELECT ctid FROM core.platform_creation_requests WHERE expires_at <= statement_timestamp()
      ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
    )
  `)
  if (key === null) return create()
  const identity = [actorId, operation, hash(key)]
  const requestHash = hash(JSON.stringify(input))
  const [claimed] = await sql.query(`
    INSERT INTO core.platform_creation_requests AS previous (actor_id, operation, key_hash, request_hash, expires_at)
    VALUES ($1, $2, $3, $4, clock_timestamp() + interval '24 hours')
    ON CONFLICT (actor_id, operation, key_hash) DO UPDATE SET
      request_hash = EXCLUDED.request_hash, response = NULL, expires_at = EXCLUDED.expires_at
    WHERE previous.expires_at <= clock_timestamp()
    RETURNING key_hash
  `, [...identity, requestHash])
  if (!claimed) {
    const [row] = await sql.query(`
      SELECT request_hash, response FROM core.platform_creation_requests WHERE actor_id = $1 AND operation = $2 AND key_hash = $3
    `, identity)
    const previous = storedResult.safeParse(row)
    if (!previous.success) throw new WfError('db.invalid_creation_request', 'Invalid stored creation request')
    if (previous.data.request_hash !== requestHash) {
      throw new WfError('conflict.idempotency_key', 'This idempotency key was already used for different input')
    }
    const response = schema.safeParse(previous.data.response)
    if (!response.success) throw new WfError('db.invalid_creation_request', 'Invalid stored creation response')
    return response.data
  }
  const response = await create()
  await sql.query(`
    UPDATE core.platform_creation_requests SET response = $4::jsonb, expires_at = clock_timestamp() + interval '24 hours'
    WHERE actor_id = $1 AND operation = $2 AND key_hash = $3
  `, [...identity, response])
  return response
}
