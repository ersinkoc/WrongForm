import { createHmac, hkdfSync } from 'node:crypto'
import { lookupKey } from '@wrongform/kernel'
import type { InstallationKeySource } from '@wrongform/kernel'

export function createSubmissionIdentityDigest(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.submission-identity.v1', 32))
  return (tenantId: string, formId: string, channel: 'email' | 'phone', value: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, formId, channel, value])).digest('hex')
}

// The response is always the outer relation s. This check exposes only availability.
export const hasVerifiedResponseEmail = `s.verified_email_hash IS NOT NULL AND (s.respondent_email IS NOT NULL OR EXISTS (
  SELECT 1 FROM core.respondent_sessions original
  WHERE original.tenant_id = s.tenant_id AND original.form_id = s.form_id AND original.form_version_id = s.form_version_id
    AND original.id = s.session_id AND jsonb_typeof(original.verified->'email') = 'object'
))`
