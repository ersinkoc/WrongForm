import { createHmac, hkdfSync } from 'node:crypto'
import { lookupKey } from '@wrongform/kernel'
import type { InstallationKeySource } from '@wrongform/kernel'

export function privacyRequestAddress(tenantId: string, id: string) {
  return { tenantId, owner: 'core-gdpr', name: id }
}

export function createPrivacySubjectHash(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.gdpr-subject.v1', 32))
  return (tenantId: string, normalizedEmail: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, normalizedEmail])).digest('hex')
}
