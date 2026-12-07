import type { ApprovedAiForm } from '@wrongform/builder-react/ai'

export interface DigitizeApproval {
  readonly jobId: string
  readonly proposal: ApprovedAiForm
}

export function digitizeSessionKey(tenantId: string | null, userId: string | null, workspaceId: string | undefined) {
  return tenantId && userId && workspaceId ? `wrongform.digitize:${tenantId}:${userId}:${workspaceId}` : undefined
}

export function forgetDigitizeJob(key: string | undefined) {
  if (!key) return
  try { sessionStorage.removeItem(key) } catch { /* The browser may disable session storage. */ }
}
