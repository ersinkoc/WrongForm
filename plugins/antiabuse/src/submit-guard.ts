import type { FormSubmissionGuard } from '@wrongform/plugin-sdk'

export const reviewSubmission: FormSubmissionGuard = ({ honeypotEnabled, honeypotValue, minFillSeconds, elapsedMs }) =>
  (honeypotEnabled && honeypotValue !== '') || elapsedMs < minFillSeconds * 1000 ? 'reject' : 'allow'
