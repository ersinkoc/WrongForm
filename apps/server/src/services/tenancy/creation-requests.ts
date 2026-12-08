import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import type { HttpParameter } from '../../http/route.js'

const storedResult = v.strictObject({ request_hash: v.string(), response: v.unknown() })
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export const idempotencyKey = {
  in: 'header', name: 'Idempotency-Key', required: false, schema: v.string().max(128).regex(/^[!-~]+$/u),
} as const satisfies HttpParameter

type CreationScope =
  | { readonly actorId: string; readonly operation: 'plan.create' | 'tenant.create' | 'owner.invitation.resend'; readonly tenantId?: never }
  | {
    readonly actorId: string
    readonly operation: 'legal_hold.create' | 'tenant_script.create' | 'gdpr.request.create' | 'role.create' | 'workspace.create' | 'workspace_grant.create' | 'apikey.create' | 'scim.credential.create' | 'invitation.create'
      | 'submission.create' | 'submission.correction.create' | 'submission.note.create' | 'submission.view.create' | 'export.create' | 'export.schedule.create' | 'form.create' | 'form.media.upload' | 'form.duplicate' | 'form.publish' | 'form.restore' | 'form.comment.create' | 'block.create' | 'form.link.create' | 'form.link.bulk'
      | 'workflow.create' | 'workflow.run.create' | 'workflow.run.retry'
      | 'webhook.create' | 'webhook.redeliver' | 'theme.create' | 'theme.media.upload' | 'domain.create' | 'dataset.create' | 'dataset.import' | 'document.create' | 'document.regenerate' | 'document.batch' | 'document_template.create' | 'document.overlay.upload' | 'ai.digitize.source' | 'ai.digitize.job' | 'ai.digitize.image' | 'ai.digitize.docx'
    readonly tenantId: string
  }

type TenantCreationScope = Extract<CreationScope, { readonly tenantId: string }>

function storedResponse<Body>(row: unknown, requestHash: string, schema: v.Schema<Body, unknown, unknown>) {
  const previous = storedResult.safeParse(row)
  if (!previous.success) throw new WfError('db.invalid_creation_request', 'Invalid stored creation request')
  if (previous.data.request_hash !== requestHash) {
    throw new WfError('conflict.idempotency_key', 'This idempotency key was already used for different input')
  }
  const response = schema.safeParse(previous.data.response)
  if (!response.success) throw new WfError('db.invalid_creation_request', 'Invalid stored creation response')
  return response.data
}

export async function readTenantCreationResult<Body>(sql: SqlExecutor, { tenantId, actorId, operation }: TenantCreationScope,
  key: string, input: readonly (string | number | null | readonly string[])[], schema: v.Schema<Body, unknown, unknown>): Promise<Body | undefined> {
  const [row] = await sql.query(`
    SELECT request_hash, response FROM core.tenant_creation_requests
    WHERE tenant_id = $1 AND actor_id = $2 AND operation = $3 AND key_hash = $4 AND expires_at > clock_timestamp()
  `, [tenantId, actorId, operation, hash(key)])
  return row ? storedResponse(row, hash(JSON.stringify(input)), schema) : undefined
}

export async function replayCreation<Body extends Record<string, unknown>>(
  sql: SqlExecutor, { actorId, operation, tenantId }: CreationScope, key: string | null,
  input: readonly (string | number | null | readonly string[])[], schema: v.Schema<Body, unknown, unknown>, create: () => Promise<Body>,
): Promise<Body> {
  const table = tenantId === undefined ? 'core.platform_creation_requests' : 'core.tenant_creation_requests'
  await sql.query(`
    DELETE FROM ${table} WHERE ctid IN (
      SELECT ctid FROM ${table} WHERE expires_at <= statement_timestamp()
      ${tenantId === undefined ? '' : 'AND tenant_id = $1'}
      ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
    )
  `, tenantId === undefined ? [] : [tenantId])
  if (key === null) return create()
  const identity = [actorId, operation, hash(key)]
  const columns = ['actor_id', 'operation', 'key_hash']
  if (tenantId !== undefined) {
    identity.push(tenantId)
    columns.push('tenant_id')
  }
  const keyColumns = columns.join(', ')
  const keyParams = columns.map((_, index) => `$${index + 1}`).join(', ')
  const keyFilter = columns.map((column, index) => `${column} = $${index + 1}`).join(' AND ')
  const valueParam = `$${identity.length + 1}`
  const requestHash = hash(JSON.stringify(input))
  const [claimed] = await sql.query(`
    INSERT INTO ${table} AS previous (${keyColumns}, request_hash, expires_at)
    VALUES (${keyParams}, ${valueParam}, clock_timestamp() + interval '24 hours')
    ON CONFLICT (${keyColumns}) DO UPDATE SET
      request_hash = EXCLUDED.request_hash, response = NULL, expires_at = EXCLUDED.expires_at
    WHERE previous.expires_at <= clock_timestamp()
    RETURNING key_hash
  `, [...identity, requestHash])
  if (!claimed) {
    const [row] = await sql.query(`
      SELECT request_hash, response FROM ${table} WHERE ${keyFilter}
    `, identity)
    return storedResponse(row, requestHash, schema)
  }
  const response = await create()
  await sql.query(`
    UPDATE ${table} SET response = ${valueParam}::jsonb, expires_at = clock_timestamp() + interval '24 hours'
    WHERE ${keyFilter}
  `, [...identity, response])
  return response
}
