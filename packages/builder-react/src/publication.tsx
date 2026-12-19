import type { DraftCheckIssue, FormSchema, Node, NodeId, WebSocketBuilderTransport } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Button, CheckIcon, CloseIcon, Dialog, Field, IconButton, Textarea } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { DraftIssues } from './draft-check.js'
import styles from './builder.module.css'

interface PublicationProps {
  readonly publish: WebSocketBuilderTransport['publishDraft']
  readonly rev: number
  readonly disabled: boolean
  readonly nodes: FormSchema['nodes']
  readonly retention: FormSchema['settings']['retention']
  readonly label: (node: Node) => string
  readonly locate: (id: NodeId) => void
  readonly focusField: (id: NodeId) => boolean
  readonly onPublished: () => void
  readonly shareHref?: string
  readonly t: FormViewProps['t']
}

type PublicationState =
  | { readonly kind: 'ready' | 'publishing' | 'retry' | 'stale' | 'failed' }
  | { readonly kind: 'invalid'; readonly issues: readonly DraftCheckIssue[] }
  | { readonly kind: 'published'; readonly version: number; readonly warnings: readonly DraftCheckIssue[] }

export function Publication({ publish, rev, disabled, nodes, retention, label, locate, focusField, onPublished, shareHref, t }: PublicationProps) {
  const [state, setState] = useState<PublicationState>({ kind: 'ready' })
  const [review, setReview] = useState({ rev, retention })
  const { rev: draftRev, retention: reviewedRetention } = review
  const [notes, setNotes] = useState('')
  const attempt = useRef<{ readonly key: string; readonly rev: number; readonly notes: string } | null>(null)
  const request = useRef<AbortController | null>(null)
  const retainOutcome = useRef(false)
  const destination = useRef<NodeId | null>(null)
  const confirmation = useRef<HTMLParagraphElement>(null)
  const noteField = useRef<HTMLTextAreaElement>(null)
  const focusReview = useRef(false)
  const running = state.kind === 'publishing'
  const draftChanged = draftRev !== rev
  const stale = state.kind === 'stale' || (draftChanged && !running && state.kind !== 'retry')

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (state.kind === 'published') confirmation.current?.focus()
    if (state.kind === 'ready' && focusReview.current) {
      focusReview.current = false
      noteField.current?.focus()
    }
  }, [draftRev, state.kind])

  function reviewLatest() {
    if (disabled || !stale || !draftChanged) return
    attempt.current = null
    focusReview.current = true
    setReview({ rev, retention })
    setState({ kind: 'ready' })
  }

  function submit() {
    if (disabled || stale || request.current) return
    const text = notes.trim()
    const previous = attempt.current
    const next = previous && previous.rev === draftRev && previous.notes === text
      ? previous : { key: crypto.randomUUID(), rev: draftRev, notes: text }
    attempt.current = next
    const abort = new AbortController()
    request.current = abort
    setState({ kind: 'publishing' })
    void publish({ expectedDraftRev: next.rev, ...(next.notes && { notes: next.notes }) }, next.key, abort.signal)
      .then(result => {
        if (abort.signal.aborted) return
        if (!result.success) {
          if (result.error.code === 'request_failed') {
            setState({ kind: result.error.apiCode === 'conflict.stale' ? 'stale' : 'failed' })
          } else setState({ kind: 'retry' })
        } else if ('status' in result.data) {
          setState({ kind: 'invalid', issues: (result.data.issues ?? []).map(issue => ({ ...issue, severity: 'error' })) })
        } else {
          setState({ kind: 'published', version: result.data.version, warnings: result.data.warnings })
          onPublished()
        }
      }, () => {
        if (!abort.signal.aborted) setState({ kind: 'retry' })
      }).finally(() => { request.current = null })
  }

  function locateIssue(id: NodeId) {
    destination.current = id
    locate(id)
  }

  return <Dialog.Root onOpenChange={open => {
    if (!open) {
      retainOutcome.current = running
      return
    }
    if (running || state.kind === 'retry') return
    if (retainOutcome.current) {
      retainOutcome.current = false
      return
    }
    if (state.kind === 'stale' && !draftChanged) return
    setReview({ rev, retention })
    if (state.kind === 'published') { setNotes(''); attempt.current = null }
    setState({ kind: 'ready' })
  }}>
    <Dialog.Trigger asChild><Button disabled={disabled}>{t('builder.publish')}</Button></Dialog.Trigger>
    <Dialog.Content className={styles.drawer} portalContainer={document.body} aria-describedby={undefined}
      onOpenAutoFocus={event => {
        if (state.kind === 'published' && confirmation.current) {
          event.preventDefault()
          confirmation.current.focus()
        }
      }}
      onCloseAutoFocus={event => {
        const id = destination.current
        destination.current = null
        if (id && focusField(id)) event.preventDefault()
      }}>
      <div className={styles.drawerHeader}>
        <Dialog.Title>{t('builder.publishTitle')}</Dialog.Title>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={18} height={18} /></IconButton></Dialog.Close>
      </div>
      {state.kind === 'published' ? <div className="grid gap-3">
        <p ref={confirmation} className={styles.checkEmpty} role="status" tabIndex={-1}><CheckIcon width={19} height={19} />
          {t('builder.publishedVersion', { version: state.version })}
        </p>
        {shareHref && <a className="w-fit font-semibold" href={shareHref}>{t('share.open')}</a>}
        {state.warnings.length > 0 && <DraftIssues issues={state.warnings} nodes={nodes} label={label} locate={locateIssue} t={t} />}
      </div> : <form className="grid gap-3" onSubmit={event => { event.preventDefault(); submit() }}>
        {stale && <div className="grid justify-items-start gap-2">
          <p role="status">{t(draftChanged ? 'builder.publishStale' : 'builder.publishWaitingForDraft')}</p>
          <Button type="button" variant="secondary" disabled={disabled || !draftChanged} onClick={reviewLatest}>
            {t('builder.publishReviewLatest')}
          </Button>
        </div>}
        {state.kind === 'retry' && <p role="alert">{t('builder.publishRetry')}</p>}
        {state.kind === 'failed' && <p role="alert">{t('builder.publishFailed')}</p>}
        {state.kind === 'invalid' && !stale && <>
          <p role="alert">{t('builder.publishInvalid')}</p>
          <DraftIssues issues={state.issues} nodes={nodes} label={label} locate={locateIssue} t={t} />
        </>}
        {reviewedRetention && <div className="grid gap-1 rounded-lg border border-(--wf-color-border) p-3 text-sm">
          <p className="m-0 font-semibold">{t('builder.responseRetention')}</p>
          <p className="m-0">{t('builder.publishRetention.' + reviewedRetention.action, { days: reviewedRetention.afterDays })}</p>
        </div>}
        <Field label={t('builder.publishNotes')}>{control => <Textarea {...control} ref={noteField} rows={3}
          maxLength={2000} value={notes} onChange={event => setNotes(event.currentTarget.value)}
          disabled={running || stale || state.kind === 'retry'} />}</Field>
        <Button className="justify-self-start" type="submit" disabled={disabled || stale || running}>
          {t(running ? 'builder.publishing' : 'builder.publishVersion')}
        </Button>
      </form>}
    </Dialog.Content>
  </Dialog.Root>
}
