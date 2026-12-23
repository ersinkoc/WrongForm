import { v } from '@oxog/vld'
import type { InstallationKeySource, SqlExecutor } from '@wrongform/kernel'
import { openVerifiedContact, verifiedContactValue } from '../respondent/verified-contact.js'
import type { ContactKeys } from '../respondent/verified-contact.js'
import { createSubmissionIdentityDigest } from '../submissions/verified-email.js'

export const verifiedResponseRecipientColumns = v.strictObject({
  recipient: v.email().nullable(), verifiedEmail: verifiedContactValue.nullable(),
  verifiedEmailHash: v.string().regex(/^[0-9a-f]{64}$/u), sessionId: v.string().nullable(), formId: v.string(), versionId: v.string(),
})

export function createVerifiedResponseRecipient(masterKey: InstallationKeySource, keys?: Pick<ContactKeys, 'forVersion'>) {
  const digest = createSubmissionIdentityDigest(masterKey)
  return async (tx: SqlExecutor, tenantId: string, record: v.infer<typeof verifiedResponseRecipientColumns>) => {
    if (record.recipient !== null) return record.recipient
    const { sessionId, formId, versionId, verifiedEmail, verifiedEmailHash } = record
    if (!sessionId || !verifiedEmail || typeof verifiedEmail === 'string') return undefined
    const opened = await openVerifiedContact(tx, { tenantId, sessionId, formVersionId: versionId }, 'email', verifiedEmail, keys)
    const email = v.email().safeParse(opened)
    return email.success && digest(tenantId, formId, 'email', email.data.toLowerCase()) === verifiedEmailHash ? email.data : undefined
  }
}
