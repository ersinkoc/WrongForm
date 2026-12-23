import { v } from '@oxog/vld'
import { appendAudit, installationKeys } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor } from '@wrongform/kernel'

const storedContact = v.strictObject({ ciphertext: v.instanceof(Uint8Array), keyVersion: v.number().int().positive() })
const email = v.email()

export function receiptContactAddress(tenantId: string, submissionId: string) {
  return { tenantId, owner: 'core-receipt-contact', name: submissionId }
}

export function createProtectedReceiptContact(masterKey: InstallationKeySource) {
  const keys = installationKeys(masterKey).secrets
  return {
    encrypt(tenantId: string, submissionId: string, recipient: string) {
      return keys.encrypt(receiptContactAddress(tenantId, submissionId), recipient)
    },
    async read(tx: SqlExecutor, tenantId: string, submissionId: string, authority = tx) {
      const [row] = await tx.query(`
        SELECT receipt_recipient AS ciphertext, receipt_recipient_key_version AS "keyVersion"
        FROM core.submissions WHERE tenant_id = $1 AND id = $2 AND receipt_recipient IS NOT NULL
          AND deleted_at IS NULL AND anonymized_at IS NULL FOR SHARE
      `, [tenantId, submissionId])
      if (!row) return
      const { ciphertext, keyVersion } = storedContact.parse(row)
      const recipient = email.parse(keys.decrypt(receiptContactAddress(tenantId, submissionId), ciphertext, keyVersion))
      await appendAudit(authority, { tenantId, actor: { type: 'system', id: null }, action: 'submission.sensitive_read',
        subject: { type: 'submission', id: submissionId }, data: {}, occurredAt: new Date().toISOString() })
      return recipient
    },
  }
}
