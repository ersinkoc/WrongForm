import { createHmac, hkdfSync } from 'node:crypto'

export function createSubmissionEditToken(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-edit.v1', 32))
  return (tenantId: string, sessionId: string, submissionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, sessionId, submissionId])).digest('base64url')
}
