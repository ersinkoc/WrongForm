import type { DraftCheckIssue, FormSchema } from '@wrongform/builder-core'

export function responseRetentionIssues({ settings }: FormSchema, maximumNewRuleDays?: number): DraftCheckIssue[] {
  const days = settings.retention?.afterDays
  if (maximumNewRuleDays === undefined || days === undefined || days <= maximumNewRuleDays) return []
  return [{ code: 'retention.installation_limit', severity: 'error', path: ['settings', 'retention', 'afterDays'],
    message: 'The retention period exceeds the installation maximum of ' + maximumNewRuleDays + ' days.' }]
}
