import type { BlockCatalogEntry, BlockUpdateError, Node, Op } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { AlertDialog, Badge, Button, LayersIcon } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import type { BlockLibraryConnection } from './block-library.js'

type TenantBlock = Extract<BlockCatalogEntry, { source: 'tenant' }>
type ReviewError = BlockUpdateError | 'pending'
export type BlockUpdateReview = { readonly revision: number; readonly ops: readonly Op[] } | { readonly error: ReviewError }
const updateErrors: Record<ReviewError, string> = {
  unavailable: 'builder.blockUpdateUnavailable', placement: 'builder.blockUpdatePlacement', fields: 'builder.blockUpdateFields',
  rules: 'builder.blockUpdateRules', 'too-large': 'builder.blockUpdateLarge', pending: 'builder.blockUpdatePending',
}

export function LinkedBlock({ reference, detach, load, epoch, revision, pending, prepare, apply, t }: {
  readonly reference: NonNullable<Node['blockRef']>
  readonly detach: () => void
  readonly load: BlockLibraryConnection['load'] | undefined
  readonly epoch: number
  readonly revision: number
  readonly pending: boolean
  readonly prepare: (block: TenantBlock) => BlockUpdateReview
  readonly apply: (plan: Extract<BlockUpdateReview, { revision: number }>) => boolean
  readonly t: FormViewProps['t']
}) {
  const section = useRef<HTMLElement>(null)
  const detaching = useRef(false)
  const [listed, setListed] = useState<TenantBlock>()
  const [review, setReview] = useState<{ readonly block: TenantBlock; readonly plan: BlockUpdateReview }>()
  const [retry, setRetry] = useState(false)
  const { blockId, version, detached, link } = reference
  const canUpdate = !detached && link !== undefined
  const available = canUpdate && listed?.id === blockId && listed.version > version ? listed : undefined
  const next = review?.plan
  const stale = retry || next !== undefined && 'revision' in next && (next.revision !== revision || pending)
  const issue = stale ? 'builder.blockUpdateStale' : next && 'error' in next ? updateErrors[next.error] : undefined

  useEffect(() => {
    if (!load || !canUpdate) return
    let active: AbortController | undefined
    function refresh() {
      active?.abort()
      const request = new AbortController()
      active = request
      void load?.(request.signal).then(blocks => {
        if (!request.signal.aborted) setListed(blocks.find((block): block is TenantBlock => block.source === 'tenant' && block.id === blockId))
      }, () => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    return () => {
      active?.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [blockId, canUpdate, load, epoch])

  function inspect(block: TenantBlock) {
    setRetry(false)
    setReview({ block, plan: prepare(block) })
  }

  return <section ref={section} tabIndex={-1} aria-label={t('builder.blockReference')}
    className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
      <LayersIcon width={16} height={16} aria-hidden="true" />
      <strong className="font-medium">{t('builder.blockReference')}</strong>
      <Badge>{t('builder.blockVersion', { version: reference.version })}</Badge>
      {reference.detached && <Badge>{t('builder.blockDetached')}</Badge>}
    </div>
    {available && <AlertDialog.Root open={review !== undefined} onOpenChange={open => { if (!open) setReview(undefined) }}>
      <AlertDialog.Trigger asChild><Button type="button" className="justify-self-start" onClick={() => inspect(available)}>
        {t('builder.blockUpdateTo', { version: available.version })}
      </Button></AlertDialog.Trigger>
      {review && <AlertDialog.Content portalContainer={document.body}>
        <AlertDialog.Title>{t('builder.blockUpdateTitle')}</AlertDialog.Title>
        <AlertDialog.Description>{t('builder.blockUpdateDescription', { version: review.block.version })}</AlertDialog.Description>
        {'revision' in review.plan && <p className="m-0 rounded-lg bg-(--wf-color-background) px-3 py-2 text-sm">
          {t('builder.blockUpdatePlan', { count: review.plan.ops.length, revision: review.plan.revision })}
        </p>}
        {issue && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">
          {t(issue)}
        </p>}
        <footer className="flex flex-wrap justify-end gap-2">
          <AlertDialog.Cancel asChild><Button type="button" variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
          {(stale || 'error' in review.plan && review.plan.error === 'pending') && <Button type="button" variant="secondary" disabled={pending}
            onClick={() => inspect(review.block)}>{t('builder.blockUpdateReview')}</Button>}
          <AlertDialog.Action asChild><Button type="button" disabled={stale || 'error' in review.plan} onClick={event => {
            if ('revision' in review.plan && apply(review.plan)) return
            event.preventDefault()
            setRetry(true)
          }}>{t('builder.blockUpdateApply', { version: review.block.version })}</Button></AlertDialog.Action>
        </footer>
      </AlertDialog.Content>}
    </AlertDialog.Root>}
    {!detached && <AlertDialog.Root>
      <AlertDialog.Trigger asChild><Button type="button" variant="secondary" className="justify-self-start">{t('builder.blockDetach')}</Button></AlertDialog.Trigger>
      <AlertDialog.Content portalContainer={document.body}
        onCloseAutoFocus={event => {
          if (!detaching.current) return
          detaching.current = false
          event.preventDefault()
          section.current?.focus({ preventScroll: true })
        }}>
        <AlertDialog.Title>{t('builder.blockDetach')}</AlertDialog.Title>
        <AlertDialog.Description>{t('builder.blockDetachDescription')}</AlertDialog.Description>
        <footer className="flex flex-wrap justify-end gap-2">
          <AlertDialog.Cancel asChild><Button type="button" variant="secondary">{t('settings.cancel')}</Button></AlertDialog.Cancel>
          <AlertDialog.Action asChild><Button type="button" onClick={() => {
            detaching.current = true
            detach()
          }}>{t('builder.blockDetachConfirm')}</Button></AlertDialog.Action>
        </footer>
      </AlertDialog.Content>
    </AlertDialog.Root>}
  </section>
}
