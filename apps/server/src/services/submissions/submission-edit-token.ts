import { createHmac, hkdfSync } from 'node:crypto'
import { lookupKey } from '@wrongform/kernel'
import type { InstallationKeySource } from '@wrongform/kernel'

export function createSubmissionEditToken(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.submission-edit.v1', 32))
  return (tenantId: string, sessionId: string, submissionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, sessionId, submissionId])).digest('base64url')
}

export function createSubmissionCorrectionToken(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.submission-correction.v1', 32))
  return (tenantId: string, submissionId: string, correctionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, submissionId, correctionId])).digest('base64url')
}

export function createSubmissionCorrectionProof(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.submission-correction-proof.v1', 32))
  return (locator: string, nonce: string) =>
    createHmac('sha256', key).update(JSON.stringify([locator, nonce])).digest('base64url')
}

export function createSubmissionTrackingToken(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.submission-tracking.v1', 32))
  return (tenantId: string, sessionId: string, submissionId: string) =>
    createHmac('sha256', key).update(JSON.stringify([tenantId, sessionId, submissionId])).digest('base64url')
}
