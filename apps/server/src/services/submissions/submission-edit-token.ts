import { createHmac, hkdfSync } from 'node:crypto'

export function createSubmissionEditToken(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-edit.v1', 32))
  return (tenantId: string, sessionId: string, submissionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, sessionId, submissionId])).digest('base64url')
}

export function createSubmissionCorrectionToken(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-correction.v1', 32))
  return (tenantId: string, submissionId: string, correctionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, submissionId, correctionId])).digest('base64url')
}

export function createSubmissionCorrectionProof(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-correction-proof.v1', 32))
  return (locator: string, nonce: string) =>
    createHmac('sha256', key).update(JSON.stringify([locator, nonce])).digest('base64url')
}

export function createSubmissionTrackingToken(masterKey: Uint8Array) {
  const key = Buffer.from(hkdfSync('sha256', masterKey, 'wrongform', 'wrongform.submission-tracking.v1', 32))
  return (tenantId: string, sessionId: string, submissionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, sessionId, submissionId])).digest('base64url')
}
