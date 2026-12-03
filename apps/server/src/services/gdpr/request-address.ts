import { createHmac, hkdfSync } from 'node:crypto'

export function privacyRequestAddress(tenantId: string, id: string) {
  return { tenantId, owner: 'core-gdpr', name: id }
}

export function createPrivacySubjectHash(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.gdpr-subject.v1', 32))
  return (tenantId: string, normalizedEmail: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, normalizedEmail])).digest('hex')
}
