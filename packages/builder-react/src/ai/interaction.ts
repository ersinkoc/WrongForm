import type { BuilderAiEvent } from '@wrongform/builder-core'
import type { AiReviewProposal } from './ghost-review.js'

const messages = new Map([
  ['ai.provider_unavailable', 'forms.aiProviderMissing'],
  ['validation.ai_configuration', 'builder.aiCommand.providerConfiguration'],
  ['validation.ai_model_local_required', 'builder.aiCommand.localModelRequired'],
  ['validation.ai_pii_blocked', 'builder.aiCommand.sensitiveBlocked'],
  ['quota.ai_tokens', 'forms.aiQuota'],
  ['ai.busy', 'forms.aiBusy'],
  ['ai.timed_out', 'builder.aiCommand.timeout'],
  ['ai.proposal_invalid', 'forms.aiInvalidProposal'],
  ['ai.provider_failed', 'forms.aiProviderFailed'],
  ['ai.tool_failed', 'forms.aiToolFailed'],
  ['conflict.stale', 'builder.aiChat.stale'],
  ['validation.ai_thread_limit', 'builder.aiChat.full'],
  ['validation.ai_thread_reply', 'builder.aiChat.unsavedReply'],
])

export function aiErrorMessage(code: string) {
  return messages.get(code) ?? 'builder.aiCommand.failed'
}

export function aiErrorHasSettings(code: string) {
  return code === 'ai.provider_unavailable' || code === 'validation.ai_configuration' || code === 'validation.ai_model_local_required'
}

export function aiRequestErrorCode(error: unknown) {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown'
}

export function readDraftProposal(event: Extract<BuilderAiEvent, { type: 'proposal' }>, previous: AiReviewProposal | undefined): AiReviewProposal {
  if (previous || !event.original || event.transaction.source !== 'ai' || event.transaction.mode !== undefined) {
    throw new Error('Invalid edit proposal')
  }
  return { original: event.original, preview: event.preview, transaction: event.transaction }
}
