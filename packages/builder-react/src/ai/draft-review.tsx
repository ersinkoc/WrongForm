import type { AiProposalSettled, BuilderRejection, Transaction } from '@wrongform/builder-core'
import { useState } from 'react'
import { GhostReview } from './ghost-review.js'
import type { GhostReviewProps } from './ghost-review.js'
import styles from './edit-command.module.css'

export type AiDraftBlock = 'pending' | 'offline' | 'unavailable' | undefined
export type SubmitAiReview = (tx: Transaction, onSettled: AiProposalSettled) => boolean

interface DraftReviewProps extends Omit<GhostReviewProps, 'busy' | 'blocked' | 'rejections' | 'onApply'> {
  readonly submit?: SubmitAiReview
  readonly draftBlocked: AiDraftBlock
  readonly onApplied: () => void
}

type SaveState =
  | { readonly kind: 'idle' | 'saving' | 'unavailable' }
  | { readonly kind: 'rejected'; readonly rejections: readonly BuilderRejection[] }

export function AiDraftReview({ submit, draftBlocked, onApplied, ...props }: DraftReviewProps) {
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const { t } = props
  const applying = save.kind === 'saving'

  function approve(tx: Transaction) {
    if (!submit || applying || draftBlocked) return
    setSave({ kind: 'saving' })
    const queued = submit(tx, receipt => {
      if (receipt?.rejected.length) setSave({ kind: 'rejected',
        rejections: receipt.rejected.map(entry => ({ ...entry, txId: tx.txId })) })
      else if (receipt?.applied.length) onApplied()
      else setSave({ kind: 'unavailable' })
    })
    if (!queued) setSave({ kind: 'unavailable' })
  }

  return <>
    {draftBlocked && (draftBlocked !== 'pending' || !applying) && <p className={styles.status} role="status">{t(`builder.aiCommand.${draftBlocked}`)}</p>}
    {save.kind === 'unavailable' && <p className={styles.error} role="alert">{t('builder.aiCommand.saveUnavailable')}</p>}
    <GhostReview {...props} busy={applying} blocked={Boolean(draftBlocked)}
      {...(save.kind === 'rejected' && { rejections: save.rejections })}
      {...(submit && { onApply: approve })} />
  </>
}
