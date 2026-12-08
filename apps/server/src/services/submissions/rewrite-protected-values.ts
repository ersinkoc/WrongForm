import { v } from '@oxog/vld'
import { appendAudit, decryptResponseValues, encryptResponseValues, WfError } from '@wrongform/kernel'
import type { DatabasePools, TenantResponseKeyStore } from '@wrongform/kernel'

const batchSize = v.number().int().min(1).max(200)
const storedEnvelope = v.strictObject({
  id: v.string(), version: v.number().int().positive(), ciphertext: v.instanceof(Uint8Array),
})

export function rewriteProtectedResponseBatch(database: Pick<DatabasePools, 'withTenant'>,
  keys: Pick<TenantResponseKeyStore, 'current' | 'forVersion'>, tenantId: string, limit: number): Promise<number> {
  return database.withTenant(tenantId, async tx => {
    const rows = v.array(storedEnvelope).parse(await tx.query(`
      SELECT s.id, s.key_version AS version, s.encrypted_values AS ciphertext
      FROM core.submissions s JOIN core.encryption_keys k ON k.tenant_id = s.tenant_id AND k.retired_at IS NULL
      WHERE s.tenant_id = $1 AND s.key_version < k.version
      ORDER BY s.key_version, s.id LIMIT $2 FOR UPDATE OF s SKIP LOCKED
    `, [tenantId, batchSize.parse(limit)]))
    if (!rows.length) return 0

    const target = await keys.current(tx, tenantId)
    const previous = new Map<number, Uint8Array>()
    try {
      for (const { id, version, ciphertext } of rows) {
        let key = previous.get(version)
        if (!key) {
          key = (await keys.forVersion(tx, tenantId, version)).key
          previous.set(version, key)
        }
        const address = { tenantId, submissionId: id }
        const values = decryptResponseValues(key, { ...address, version }, ciphertext)
        const rewritten = encryptResponseValues(target.key, { ...address, version: target.version }, values)
        const [result] = await tx.query(`
          SELECT core.rewrite_submission_envelope($1, $2, $3, $4, $5::bytea) AS rewritten
        `, [tenantId, id, version, target.version, rewritten])
        if (result?.rewritten !== true) throw new WfError('conflict.response_key_version', 'The response key could not be rewritten')
      }
      await appendAudit(tx, {
        tenantId, actor: { type: 'system', id: null }, action: 'submission.encryption_rewritten',
        subject: { type: 'submission', id: null }, data: { submissionIds: rows.map(row => row.id), keyVersion: target.version },
      })
      return rows.length
    } finally {
      target.key.fill(0)
      for (const key of previous.values()) key.fill(0)
    }
  })
}
