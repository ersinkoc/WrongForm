import { maxBuilderChatMessage } from '@wrongform/builder-core'
import type { BuilderChatThread, BuilderChatThreadPage, BuilderChatTranscript, NodeRegistry, PageId } from '@wrongform/builder-core'
import type { FormViewProps, createDesignEngine } from '@wrongform/renderer'
import { Button, CloseIcon, CommentIcon, Dialog, Field, IconButton, Select, Textarea } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'
import { AiDraftReview } from './draft-review.js'
import type { AiDraftBlock, SubmitAiReview } from './draft-review.js'
import { readBuilderAiEvents } from './events.js'
import type { AiReviewProposal } from './ghost-review.js'
import { aiErrorHasSettings, aiErrorMessage, aiRequestErrorCode, readDraftProposal } from './interaction.js'
import styles from './chat.module.css'

export interface AiChatInput {
  readonly message: string
  readonly history?: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[]
}

export type RequestAiChat = (input: AiChatInput, signal: AbortSignal, etag?: string, thread?: string) => Promise<Response>
export type LoadAiConversation = (signal: AbortSignal, thread?: string) => Promise<{ readonly etag: string; readonly value: BuilderChatTranscript }>
export interface AiConversationActions {
  readonly list: (signal: AbortSignal, cursor?: string) => Promise<BuilderChatThreadPage>
  readonly start: (signal: AbortSignal) => Promise<BuilderChatThread>
}

interface AiChatProps {
  readonly request: RequestAiChat
  readonly load?: LoadAiConversation
  readonly conversations?: AiConversationActions
  readonly submit?: SubmitAiReview
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: FormViewProps['registry']
  readonly t: FormViewProps['t']
  readonly pageId?: PageId
  readonly settingsHref?: string
  readonly draftBlocked: AiDraftBlock
}

interface Turn {
  readonly message: string
  readonly reply: string
}

interface ActiveTurn extends Turn {
  readonly attempt: number
}

const historyLimit = 6

export function AiChat({ request, load, conversations, submit, registry, engineRegistry, fieldRegistry, t, pageId, settingsHref, draftBlocked }: AiChatProps) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [turns, setTurns] = useState<readonly Turn[]>([])
  const [active, setActive] = useState<ActiveTurn>()
  const [failure, setFailure] = useState<string>()
  const [proposal, setProposal] = useState<AiReviewProposal>()
  const [reviewing, setReviewing] = useState(false)
  const [applied, setApplied] = useState(false)
  const [revision, setRevision] = useState<string>()
  const [historyFailed, setHistoryFailed] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [selected, setSelected] = useState<BuilderChatThread>()
  const [threadPage, setThreadPage] = useState<BuilderChatThreadPage>()
  const [navigationBusy, setNavigationBusy] = useState(false)
  const [navigationError, setNavigationError] = useState(false)
  const [listVersion, setListVersion] = useState(0)
  const pending = useRef<AbortController | null>(null)
  const navigationPending = useRef<AbortController | null>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLOListElement>(null)
  const historyReady = !load || revision !== undefined
  const historyLoading = !historyReady && !historyFailed
  useEffect(() => () => {
    pending.current?.abort()
    navigationPending.current?.abort()
  }, [])
  useEffect(() => {
    if (!conversations || !open) return
    const controller = new AbortController()
    void conversations.list(controller.signal).then(result => {
      if (!controller.signal.aborted) setThreadPage(result)
    }).catch(() => {
      if (!controller.signal.aborted) setNavigationError(true)
    })
    return () => controller.abort()
  }, [open, conversations, listVersion])
  useEffect(() => {
    if (!load || !open) return
    const controller = new AbortController()
    void load(controller.signal, selected?.id).then(({ etag, value: { messages } }) => {
      if (controller.signal.aborted) return
      setTurns(messages.flatMap((message, index) => {
        const reply = messages[index + 1]
        return message.role === 'user' && reply?.role === 'assistant' ? [{ message: message.content, reply: reply.content }] : []
      }))
      setRevision(etag)
    }).catch(() => {
      if (!controller.signal.aborted) setHistoryFailed(true)
    })
    return () => controller.abort()
  }, [open, load, selected?.id, reloadCount])
  useEffect(() => {
    const list = transcript.current
    if (open && !reviewing && list) list.scrollTop = list.scrollHeight
  }, [open, reviewing, turns, active])

  useEffect(() => {
    if (open && reviewing) dialog.current?.querySelector<HTMLButtonElement>('[data-ai-chat-back]')?.focus()
  }, [open, reviewing])

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setActive(undefined)
  }

  function reload() {
    setRevision(undefined)
    setHistoryFailed(false)
    setReloadCount(count => count + 1)
  }

  function reportFailure(code: string) {
    setFailure(code)
    if (load && code === 'conflict.stale') reload()
  }

  function chooseThread(thread: BuilderChatThread) {
    setSelected(thread)
    setTurns([])
    setProposal(undefined)
    setFailure(undefined)
    setApplied(false)
    reload()
  }

  async function changeThreadList(action: 'new' | 'earlier') {
    if (!conversations || navigationPending.current || pending.current) return
    const cursor = threadPage?.nextCursor
    if (action === 'earlier' && !cursor) return
    const controller = new AbortController()
    navigationPending.current = controller
    setNavigationBusy(true)
    setNavigationError(false)
    try {
      if (action === 'new') {
        const created = await conversations.start(controller.signal)
        if (controller.signal.aborted) return
        chooseThread(created)
        setListVersion(version => version + 1)
      } else {
        const earlier = await conversations.list(controller.signal, cursor ?? undefined)
        if (controller.signal.aborted) return
        setThreadPage(previous => ({ ...earlier, items: [...previous?.items ?? [], ...earlier.items] }))
      }
    } catch {
      if (!controller.signal.aborted) setNavigationError(true)
    } finally {
      if (navigationPending.current === controller) {
        navigationPending.current = null
        setNavigationBusy(false)
      }
    }
  }

  async function ask() {
    const text = message.trim()
    if (pending.current || navigationPending.current || draftBlocked || !text || !historyReady) return
    const controller = new AbortController()
    pending.current = controller
    setFailure(undefined)
    setApplied(false)
    setActive({ message: text, reply: '', attempt: 1 })
    try {
      const history = load ? [] : turns.slice(-historyLimit).flatMap(turn => [
        { role: 'user' as const, content: turn.message },
        { role: 'assistant' as const, content: turn.reply.slice(0, maxBuilderChatMessage) },
      ])
      const response = await request({ message: text, ...(history.length && { history }) }, controller.signal, revision, selected?.id)
      let reply = ''
      let nextProposal: AiReviewProposal | undefined
      let attempt = 1
      for await (const event of readBuilderAiEvents(response)) {
        if (controller.signal.aborted) return
        if (event.type === 'attempt') {
          attempt = event.number
          reply = ''
          nextProposal = undefined
          setActive({ message: text, reply, attempt })
        }
        if (event.type === 'text') {
          reply += event.delta
          setActive({ message: text, reply, attempt })
        }
        if (event.type === 'error') {
          reportFailure(event.code)
          return
        }
        if (event.type === 'proposal') nextProposal = readDraftProposal(event, nextProposal)
      }
      const answer = reply.trim() || nextProposal?.transaction.label || (nextProposal && t('builder.aiChat.suggestionReady'))
      if (!answer) throw new Error('Empty chat response')
      if (!controller.signal.aborted) {
        setTurns(current => [...current, { message: text, reply: answer }])
        if (nextProposal) setProposal(nextProposal)
        setMessage('')
        if (load) reload()
        if (conversations) setListVersion(version => version + 1)
      }
    } catch (error) {
      if (!controller.signal.aborted) reportFailure(aiRequestErrorCode(error))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setActive(undefined)
      }
    }
  }

  function show(visible: boolean) {
    if (!visible) {
      cancel()
      navigationPending.current?.abort()
      setNavigationError(false)
    }
    if (visible && load) reload()
    setOpen(visible)
  }

  const availableThreads = new Map((threadPage?.items ?? []).map(thread => [thread.id, thread]))
  const currentThread = threadPage?.current
  if (currentThread) availableThreads.set(currentThread.id, currentThread)
  if (selected && !availableThreads.has(selected.id)) availableThreads.set(selected.id, selected)

  function renderTurn(turn: Turn, key: number | 'active') {
    return <li key={key} className={styles.turn}>
      <div className={styles.question}><span>{t('builder.aiChat.you')}</span><p>{turn.message}</p></div>
      {turn.reply && <div className={styles.answer}><span>AI</span><p>{turn.reply}</p></div>}
    </li>
  }

  return <Dialog.Root open={open} onOpenChange={show}>
    <Dialog.Trigger asChild><Button variant="secondary" aria-label={t('builder.aiChat.title')} title={t('builder.aiChat.title')}
      className={styles.trigger}><CommentIcon width={17} height={17} /><span>{t('builder.aiChat.title')}</span></Button></Dialog.Trigger>
    <Dialog.Content className={styles.dialog} data-review={Boolean(reviewing && proposal) || undefined}
      portalContainer={document.body} ref={dialog} onOpenAutoFocus={event => {
        const first = dialog.current?.querySelector<HTMLElement>('textarea, [data-ai-chat-back]')
        if (first) { event.preventDefault(); first.focus() }
      }}>
      <header className={styles.header}>
        <div>
          <Dialog.Title>{t('builder.aiChat.title')}</Dialog.Title>
          <Dialog.Description>{t('builder.aiChat.scope')}</Dialog.Description>
        </div>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={19} height={19} /></IconButton></Dialog.Close>
      </header>
      {reviewing && proposal ? <div className={styles.review}>
        <Button data-ai-chat-back variant="ghost" className={styles.back}
          onClick={() => setReviewing(false)}>{t('builder.aiChat.back')}</Button>
        <AiDraftReview proposal={proposal} registry={registry} engineRegistry={engineRegistry} fieldRegistry={fieldRegistry} t={t}
          {...(pageId && { pageId })} {...(submit && { submit })} draftBlocked={draftBlocked} onApplied={() => {
            setProposal(current => current === proposal ? undefined : current)
            setReviewing(false)
            setApplied(true)
          }} />
      </div> : <div className={styles.conversation}>
        {conversations && <div className={styles.threadControls}>
          {availableThreads.size > 0 && <Field label={t('builder.aiChat.conversation')}>{control => <Select
            triggerProps={control} value={selected?.id ?? currentThread?.id ?? ''} disabled={Boolean(active) || navigationBusy}
            options={[...availableThreads.values()].map(({ id, title }) => ({ value: id, label: title ?? t('builder.aiChat.newConversation') }))
              .concat(threadPage?.nextCursor ? [{ value: 'earlier', label: t('builder.aiChat.olderConversations') }] : [])}
            onValueChange={value => {
              const thread = availableThreads.get(value)
              if (thread) chooseThread(thread)
              else if (value === 'earlier') void changeThreadList('earlier')
            }} />}</Field>}
          <Button variant="secondary" disabled={Boolean(active) || navigationBusy}
            onClick={() => void changeThreadList('new')}>{t('builder.aiChat.newConversation')}</Button>
        </div>}
        {navigationError && <div className={styles.message}>
          <p role="alert" className={styles.error}>{t('builder.aiChat.conversationsUnavailable')}</p>
          <Button variant="secondary" onClick={() => {
            setNavigationError(false)
            setListVersion(version => version + 1)
          }}>{t('app.retry')}</Button>
        </div>}
        {turns.length > 0 || active ? <ol ref={transcript} className={styles.transcript} aria-label={t('builder.aiChat.transcript')}>
          {turns.map((turn, index) => renderTurn(turn, index))}
          {active && renderTurn(active, 'active')}
        </ol> : historyReady && <p className={styles.empty}>{t('builder.aiChat.example')}</p>}
        {proposal && <div className={styles.suggestion}>
          <Button variant="secondary" disabled={Boolean(active)} onClick={() => setReviewing(true)}>{t('builder.aiReview.title')}</Button>
        </div>}
        {applied && <p className={styles.status} role="status">{t('builder.aiChat.applied')}</p>}
        {failure && <div className={styles.message}>
          <p role="alert" className={styles.error}>{t(aiErrorMessage(failure))}</p>
          {settingsHref && aiErrorHasSettings(failure) && <a href={settingsHref}>{t('navigation.ai')}</a>}
        </div>}
        {historyLoading && <p className={styles.status} role="status">{t('builder.aiChat.loading')}</p>}
        {historyFailed && <div className={styles.message}>
          <p role="alert" className={styles.error}>{t('builder.aiChat.loadFailed')}</p>
          <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
        </div>}
        {draftBlocked && <p className={styles.status} role="status">{t(`builder.aiCommand.${draftBlocked}`)}</p>}
        <form className={styles.composer} onSubmit={event => { event.preventDefault(); void ask() }}>
          <Field label={t('builder.aiChat.input')}>{control => <Textarea {...control} rows={2} maxLength={maxBuilderChatMessage}
            value={message} disabled={Boolean(active)} onChange={event => {
              setMessage(event.currentTarget.value)
              setFailure(undefined)
            }} />}</Field>
          <div className={styles.actions}>
            {active ? <><p className={styles.status} role="status">{t(active.attempt === 1 ? 'builder.aiChat.answering' : 'forms.aiRepairing')}</p>
              <Button variant="secondary" onClick={cancel}>{t('builder.aiChat.stop')}</Button></>
              : <Button type="submit" disabled={Boolean(draftBlocked) || navigationBusy || !message.trim() || !historyReady}>{t('builder.aiChat.send')}</Button>}
          </div>
        </form>
      </div>}
    </Dialog.Content>
  </Dialog.Root>
}
