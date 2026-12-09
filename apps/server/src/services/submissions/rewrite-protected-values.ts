import { v } from '@oxog/vld'
import { appendAudit, bindOutbox, decryptResponseValues, encryptResponseValues, newId, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventCatalog, SqlExecutor, TenantResponseKeyStore } from '@wrongform/kernel'
import { withAssignedMaintenance } from '../tenancy/assigned-maintenance.js'
import { withTenantJobPlacement, type TenantJobAssignment } from '../tenancy/job-placement.js'

const batchSize = v.number().int().min(1).max(200)
const storedEnvelope = v.strictObject({
  id: v.string(), version: v.number().int().positive(), ciphertext: v.instanceof(Uint8Array),
})
type Keys = Pick<TenantResponseKeyStore, 'current' | 'forVersion'>

async function rewriteBatch(tx: SqlExecutor, authority: SqlExecutor, keys: Keys, tenantId: string, limit: number, catalog?: EventCatalog) {
  const [active] = await authority.query(`SELECT version FROM core.encryption_keys
    WHERE tenant_id = $1 AND retired_at IS NULL FOR SHARE`, [tenantId])
  if (!active) return 0
  const activeVersion = v.number().int().positive().parse(active.version)
  const rows = v.array(storedEnvelope).parse(await tx.query(`
    SELECT id, key_version AS version, encrypted_values AS ciphertext
    FROM core.submissions WHERE tenant_id = $1 AND key_version < $3
    ORDER BY key_version, id LIMIT $2 FOR UPDATE SKIP LOCKED
  `, [tenantId, limit, activeVersion]))
  const [first] = rows
  if (!first) return 0

  const target = await keys.current(authority, tenantId, { create: false })
  const previous = new Map<number, Uint8Array>()
  try {
    if (catalog) await tx.query("SELECT set_config('app.response_key_rewrite', 'enabled', true)")
    for (const { id, version, ciphertext } of rows) {
      let key = previous.get(version)
      if (!key) {
        key = (await keys.forVersion(authority, tenantId, version)).key
        previous.set(version, key)
      }
      const address = { tenantId, submissionId: id }
      const values = decryptResponseValues(key, { ...address, version }, ciphertext)
      const rewritten = encryptResponseValues(target.key, { ...address, version: target.version }, values)
      const parameters = [tenantId, id, version, target.version, rewritten]
      const [result] = catalog
        ? await tx.query(`UPDATE core.submissions SET encrypted_values = $5::bytea, key_version = $4
            WHERE tenant_id = $1 AND id = $2 AND key_version = $3 RETURNING true AS rewritten`, parameters)
        : await tx.query('SELECT core.rewrite_submission_envelope($1, $2, $3, $4, $5::bytea) AS rewritten', parameters)
      if (result?.rewritten !== true) throw new WfError('conflict.response_key_version', 'The response key could not be rewritten')
    }
    const data = { submissionIds: rows.map(row => row.id), keyVersion: target.version }
    if (catalog) {
      const events = bindOutbox(tx, catalog, { tenantId, actor: { kind: 'system' }, now: new Date(), requestId: newId('req') })
      await events.emit('submission.encryption_rewritten', data, { subject: { type: 'submission', id: first.id } })
    } else {
      await appendAudit(tx, { tenantId, actor: { type: 'system', id: null }, action: 'submission.encryption_rewritten',
        subject: { type: 'submission', id: null }, data })
    }
    return rows.length
  } finally {
    target.key.fill(0)
    for (const key of previous.values()) key.fill(0)
  }
}

export async function rewriteProtectedResponseBatch(database: Pick<DatabasePools, 'withTenant'>,
  keys: Keys, tenantId: string, limit: number): Promise<number> {
  const size = batchSize.parse(limit)
  return await withTenantJobPlacement(database, undefined, tenantId,
    (tx, authority) => rewriteBatch(tx, authority, keys, tenantId, size)) ?? 0
}

export async function rewriteAssignedResponseBatch(database: Pick<DatabasePools, 'withPlatform'>,
  keys: Keys, assignment: TenantJobAssignment, catalog: EventCatalog, limit: number): Promise<number> {
  const size = batchSize.parse(limit)
  return await withAssignedMaintenance(database, assignment,
    (tx, authority) => rewriteBatch(tx, authority, keys, assignment.tenantId, size, catalog)) ?? 0
}
