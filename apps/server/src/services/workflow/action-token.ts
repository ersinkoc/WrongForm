import { createHmac, hkdfSync } from 'node:crypto'
import type { InstallationKeySource } from '@wrongform/kernel'
import { digestOpaqueToken, lookupKey } from '@wrongform/kernel'

const maximumLifetimeMs = 7 * 86_400_000

export function createWorkflowActionToken(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.workflow-action-token.v1', 32))
  return (tenantId: string, taskId: string) => createHmac('sha256', key)
    .update(JSON.stringify([tenantId, taskId])).digest('base64url')
}

export function createWorkflowActionProof(masterKey: InstallationKeySource) {
  const key = Buffer.from(hkdfSync('sha256', lookupKey(masterKey), 'wrongform', 'wrongform.workflow-action-proof.v1', 32))
  return (locator: string, nonce: string) => createHmac('sha256', key)
    .update(JSON.stringify([locator, nonce])).digest('base64url')
}

export function createWorkflowActionIssuer(masterKey: InstallationKeySource) {
  const token = createWorkflowActionToken(masterKey)
  return (tenantId: string, taskId: string, at: string, dueAt?: string) => ({
    digest: digestOpaqueToken(token(tenantId, taskId)),
    expiresAt: new Date(Math.min(Date.parse(at) + maximumLifetimeMs, dueAt ? Date.parse(dueAt) : Infinity)).toISOString(),
  })
}

export type IssueWorkflowAction = ReturnType<typeof createWorkflowActionIssuer>
