import type { CreateFormComment, FormComment, WebSocketBuilderTransport } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { Badge, Button, Dialog, Field, Textarea } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { useCommentPages } from './use-comment-data.js'

export type CommentAnchor = FormComment['anchor']

type Translate = FormViewProps['t']
interface CommentActions {
  readonly transport: WebSocketBuilderTransport
  readonly canComment: boolean
  readonly epoch: number
  readonly refresh: () => void
  readonly t: Translate
}
interface CommentPanelProps extends CommentActions {
  readonly anchor: CommentAnchor
  readonly anchorName: (anchor: CommentAnchor) => string | undefined
  readonly navigate: (anchor: NonNullable<CommentAnchor>) => void
  readonly restoreFocus: () => void
  readonly close: () => void
  readonly locale: string
}

function Composer({ transport, t, refresh, anchor, parentId }: Pick<CommentActions, 'transport' | 't' | 'refresh'> & {
  readonly anchor: CommentAnchor
  readonly parentId?: string
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const attempt = useRef<{ body: string; key: string } | undefined>(undefined)
  const body = value.trim()

  async function send() {
    if (!body || busy) return
    setBusy(true)
    setError(false)
    const previous = attempt.current
    const key = previous?.body === body ? previous.key : crypto.randomUUID()
    attempt.current = { body, key }
    const input: CreateFormComment = parentId ? { body, parentId } : { body, anchor }
    const result = await transport.createComment(input, key, AbortSignal.timeout(10_000))
    if (result.success) {
      attempt.current = undefined
      setValue('')
      refresh()
    } else setError(true)
    setBusy(false)
  }

  return <form className="grid min-w-0 gap-2" aria-busy={busy} onSubmit={event => { event.preventDefault(); void send() }}>
    <Field label={t(parentId ? 'builder.commentReply' : 'builder.commentWrite')}>
      {control => <Textarea {...control} rows={parentId ? 2 : 3} maxLength={8_000} value={value}
        onChange={event => { setValue(event.currentTarget.value); setError(false) }} />}
    </Field>
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.commentSaveFailed')}</p>}
    <Button className="justify-self-end" type="submit" disabled={busy || !body}>{t(parentId ? 'builder.commentSendReply' : 'builder.commentPost')}</Button>
  </form>
}

function Message({ comment, formatter, t }: {
  readonly comment: FormComment
  readonly formatter: Intl.DateTimeFormat
  readonly t: Translate
}) {
  return <div className="grid min-w-0 gap-1">
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-(--wf-color-muted)">
      <strong className="font-semibold text-(--wf-color-text)">{comment.authorName || t('builder.commentUnknownAuthor')}</strong>
      <time dateTime={comment.createdAt}>{formatter.format(new Date(comment.createdAt))}</time>
    </div>
    <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{comment.body}</p>
  </div>
}

function PageActions({ state, t }: { readonly state: ReturnType<typeof useCommentPages>; readonly t: Translate }) {
  if (state.error) return <div className="flex flex-wrap items-center justify-between gap-2">
    <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.commentLoadFailed')}</p>
    <Button variant="secondary" onClick={state.refresh}>{t('app.retry')}</Button>
  </div>
  if (state.hasMore) return <Button variant="ghost" className="justify-self-start" disabled={state.loading} onClick={state.more}>
    {t('builder.commentMore')}
  </Button>
  return state.loading ? <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p> : null
}

function Replies({ id, transport, canComment, formatter, epoch, refresh, t }: CommentActions & {
  readonly id: string
  readonly formatter: Intl.DateTimeFormat
}) {
  const state = useCommentPages(transport, epoch, id)
  return <div className="grid min-w-0 gap-3 border-s-2 border-(--wf-color-border) ps-3">
    {state.items.map(comment => <Message key={comment.id} comment={comment} formatter={formatter} t={t} />)}
    <PageActions state={state} t={t} />
    {canComment && <Composer transport={transport} t={t} refresh={refresh} anchor={null} parentId={id} />}
  </div>
}

function Thread({ comment, name, formatter, navigate, transport, canComment, refresh, epoch, t }: CommentActions & {
  readonly comment: FormComment
  readonly name: string | undefined
  readonly formatter: Intl.DateTimeFormat
  readonly navigate: CommentPanelProps['navigate']
}) {
  const [expanded, setExpanded] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [error, setError] = useState(false)
  const removed = comment.anchor !== null && (comment.anchorUnavailable || name === undefined)
  const { anchor } = comment
  const resolved = comment.resolvedAt !== null

  async function resolve() {
    setResolving(true)
    const result = await transport.resolveComment(comment.id, !resolved, AbortSignal.timeout(10_000))
    if (result.success) refresh()
    setError(!result.success)
    setResolving(false)
  }

  return <li className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-3">
    <div className="flex flex-wrap items-center gap-2">
      {removed ? <Badge>{t('builder.commentMissingAnchor')}</Badge> : anchor && name
        ? <Button variant="ghost" className="max-w-full break-words" onClick={() => navigate(anchor)}>{name}</Button>
        : <Badge>{t('builder.commentWholeForm')}</Badge>}
      {resolved && <Badge>{t('builder.commentResolved')}</Badge>}
    </div>
    <Message comment={comment} formatter={formatter} t={t} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button variant="secondary" aria-expanded={expanded} onClick={() => setExpanded(current => !current)}>
        {t(expanded ? 'builder.commentHideReplies' : 'builder.commentReplies')}
      </Button>
      {canComment && <Button variant="ghost" disabled={resolving} onClick={() => { void resolve() }}>
        {t(resolved ? 'builder.commentReopen' : 'builder.commentResolve')}
      </Button>}
    </div>
    {error && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('builder.commentSaveFailed')}</p>}
    {expanded && <Replies id={comment.id} formatter={formatter} transport={transport} canComment={canComment} epoch={epoch} refresh={refresh} t={t} />}
  </li>
}

export function CommentPanel({ anchor, anchorName, navigate, restoreFocus, close, locale, ...actions }: CommentPanelProps) {
  const { transport, epoch, canComment, t } = actions
  const state = useCommentPages(transport, epoch)
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const skipFocus = useRef(false)
  const title = anchorName(anchor)
  return <Dialog.Root open onOpenChange={open => { if (!open) close() }}>
    <Dialog.Content portalContainer={document.body} onCloseAutoFocus={event => {
      event.preventDefault()
      if (!skipFocus.current) restoreFocus()
    }} className="[inset:0_0_0_auto]! [transform:none]! [inline-size:min(100%,32rem)]! [max-block-size:100dvh]! [border-radius:1rem_0_0_1rem]!">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <header className="grid min-w-0 gap-1">
          <Dialog.Title>{t('builder.comments')}</Dialog.Title>
          <Dialog.Description>{title ? t('builder.commentLocation', { name: title }) : t('builder.commentWholeForm')}</Dialog.Description>
        </header>
        <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
      </div>
      {canComment && <Composer anchor={anchor} {...actions} />}
      {state.items.length > 0 && <ul className="m-0 grid min-w-0 list-none gap-3 p-0" aria-label={t('builder.commentThreads')}>
        {state.items.map(comment => <Thread key={comment.id} comment={comment} name={anchorName(comment.anchor)} formatter={formatter}
          navigate={next => { skipFocus.current = true; navigate(next) }} {...actions} />)}
      </ul>}
      {!state.loading && !state.error && !state.items.length && <p role="status" className="m-0 rounded-lg bg-(--wf-color-background) p-3 text-sm">
        {t('builder.commentEmpty')}
      </p>}
      <PageActions state={state} t={t} />
    </Dialog.Content>
  </Dialog.Root>
}
