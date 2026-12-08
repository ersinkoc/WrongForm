import { v } from '@oxog/vld'
import { appendAudit, formValuesSchema, migrateSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools } from '@wrongform/kernel'
import type { createProtectedReceiptContact } from '../notify/protected-receipt-contact.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { projectedFields } from './submission-fields.js'

const submissionId = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{26}$/u)
const batchSize = v.number().int().min(1).max(200)
const rowSchema = v.strictObject({
  id: submissionId, schema: v.unknown(), values: formValuesSchema, recipient: v.string().nullable(),
})
const email = v.string().trim().toLowerCase().email()

export function sealLegacyResponseBatch(database: Pick<DatabasePools, 'withTenant'>,
  protection: Pick<ReturnType<typeof createProtectedResponseValues>, 'seal'>,
  receipt: Pick<ReturnType<typeof createProtectedReceiptContact>, 'encrypt'>,
  tenantId: string, limit: number, after?: string) {
  const size = batchSize.parse(limit)
  const cursor = after === undefined ? '' : submissionId.parse(after)
  return database.withTenant(tenantId, async tx => {
    const rows = v.array(rowSchema).parse(await tx.query(`
      SELECT s.id, f.schema, s."values",
        CASE WHEN s.verified_email_hash IS NULL THEN s.respondent_email::text END AS recipient
      FROM core.submissions s
      JOIN core.form_versions f ON f.tenant_id = s.tenant_id AND f.form_id = s.form_id AND f.id = s.form_version_id
      WHERE s.tenant_id = $1 AND s.id > $2 AND s.key_version IS NULL AND s.encrypted_values IS NULL AND s.anonymized_at IS NULL
      ORDER BY s.id LIMIT $3 FOR UPDATE OF s
    `, [tenantId, cursor, size]))
    const sealed: string[] = []
    for (const row of rows) {
      const current = migrateSchema(row.schema)
      if (!current.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
      const schema = current.data
      if (!Object.values(schema.nodes).some(node => node.kind === 'field' && node.sensitive)) continue
      const storage = await protection.seal(tx, { tenantId, submissionId: row.id }, schema, row.values)
      if (storage.encryptedValues === null) continue
      const recipient = email.safeParse(row.recipient).data
      const hiddenRecipient = recipient !== undefined && Array.from(projectedFields(schema, row.values)).some(({ node, value }) =>
        node.type === 'core-fields/email' && node.sensitive && email.safeParse(value).data === recipient)
      const contact = hiddenRecipient && row.recipient !== null ? receipt.encrypt(tenantId, row.id, row.recipient.trim()) : undefined
      const [result] = await tx.query(`
        SELECT core.seal_legacy_submission($1, $2, $3::jsonb, $4, $5::bytea, $6::text[], $7::bytea, $8) AS sealed
      `, [tenantId, row.id, storage.values, storage.keyVersion, storage.encryptedValues, storage.protectedEmailHashes ?? [],
        contact?.ciphertext ?? null, contact?.keyVersion ?? null])
      if (result?.sealed !== true) throw new WfError('conflict.response_key_version', 'The legacy response could not be sealed')
      sealed.push(row.id)
    }
    if (sealed.length > 0) {
      await appendAudit(tx, {
        tenantId, actor: { type: 'system', id: null }, action: 'submission.legacy_encryption_sealed',
        subject: { type: 'submission', id: null }, data: { submissionIds: sealed },
      })
    }
    return { scanned: rows.length, sealed: sealed.length, next: rows.length === size ? rows.at(-1)?.id ?? null : null }
  })
}
