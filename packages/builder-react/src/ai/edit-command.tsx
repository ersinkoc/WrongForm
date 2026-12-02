import type { NodeId, NodeRegistry, PageId } from '@wrongform/builder-core'
import type { FormViewProps, createDesignEngine } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, Field, IconButton, StarIcon, Textarea } from '@wrongform/ui'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { readBuilderAiEvents } from './events.js'
import { AiDraftReview } from './draft-review.js'
import type { AiDraftBlock, SubmitAiReview } from './draft-review.js'
import type { AiReviewProposal } from './ghost-review.js'
import { aiErrorHasSettings, aiErrorMessage, aiRequestErrorCode, readDraftProposal } from './interaction.js'
import styles from './edit-command.module.css'

export interface AiEditInput {
  readonly instruction: string
  readonly selection?: readonly NodeId[]
}

export type RequestAiEdit = (input: AiEditInput, signal: AbortSignal) => Promise<Response>

interface CommandScope {
  readonly selection: readonly NodeId[]
  readonly pageId?: PageId
}

interface AiEditProps {
  readonly scope: CommandScope
  readonly request: RequestAiEdit
  readonly submit: SubmitAiReview
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: FormViewProps['registry']
  readonly t: FormViewProps['t']
  readonly settingsHref?: string
  readonly draftBlocked: AiDraftBlock
}

type CommandState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly attempt: number }
  | { readonly kind: 'error'; readonly code: string }
  | { readonly kind: 'review'; readonly proposal: AiReviewProposal }

function AiEditBody({ scope, request, submit, registry, engineRegistry, fieldRegistry, t, settingsHref, draftBlocked, close }: AiEditProps & {
  readonly close: () => void
}) {
  const [instruction, setInstruction] = useState('')
  const [state, setState] = useState<CommandState>({ kind: 'idle' })
  const pending = useRef<AbortController | null>(null)
  const reviewHeading = useRef<HTMLDivElement>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const reviewing = state.kind === 'review'
  useEffect(() => {
    if (reviewing) reviewHeading.current?.focus()
  }, [reviewing])

  const tooManySelected = scope.selection.length > 128
  const running = state.kind === 'running'
  const failure = state.kind === 'error' ? state.code : undefined

  async function generate() {
    if (pending.current || draftBlocked || tooManySelected || !instruction.trim()) return
    const controller = new AbortController()
    pending.current = controller
    setState({ kind: 'running', attempt: 1 })
    try {
      const response = await request({ instruction: instruction.trim(),
        ...(scope.selection.length && { selection: scope.selection }) }, controller.signal)
      let proposal: AiReviewProposal | undefined
      for await (const event of readBuilderAiEvents(response)) {
        if (controller.signal.aborted) return
        if (event.type === 'attempt') setState({ kind: 'running', attempt: event.number })
        if (event.type === 'error') {
          setState({ kind: 'error', code: event.code })
          return
        }
        if (event.type === 'proposal') proposal = readDraftProposal(event, proposal)
      }
      if (!proposal) throw new Error('Missing edit proposal')
      if (!controller.signal.aborted) setState({ kind: 'review', proposal })
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'error', code: aiRequestErrorCode(error) })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setState({ kind: 'idle' })
  }

  return state.kind === 'review' ? <div ref={reviewHeading} tabIndex={-1} className={styles.review}>
    <AiDraftReview proposal={state.proposal} registry={registry} engineRegistry={engineRegistry} fieldRegistry={fieldRegistry} t={t}
      {...(scope.pageId && { pageId: scope.pageId })} submit={submit} draftBlocked={draftBlocked} onApplied={close} />
    <Button variant="ghost" className={styles.restart} disabled={Boolean(draftBlocked)}
      onClick={() => setState({ kind: 'idle' })}>{t('builder.aiCommand.newRequest')}</Button>
  </div> : <form className={styles.prompt} onSubmit={event => { event.preventDefault(); void generate() }}>
    {draftBlocked && <p className={styles.status} role="status">{t(`builder.aiCommand.${draftBlocked}`)}</p>}
    <Field label={t('builder.aiCommand.instruction')}>{control => <Textarea {...control} rows={4} maxLength={6_000}
      placeholder={t('builder.aiCommand.example')} value={instruction} disabled={running}
      onChange={event => { setInstruction(event.currentTarget.value); setState({ kind: 'idle' }) }} />}</Field>
    {tooManySelected && <p className={styles.error} role="alert">{t('builder.aiCommand.selectionLimit')}</p>}
    {failure && <div className={styles.message}>
      <p role="alert" className={styles.error}>{t(aiErrorMessage(failure))}</p>
      {settingsHref && aiErrorHasSettings(failure)
        && <a href={settingsHref}>{t('navigation.ai')}</a>}
    </div>}
    <div className={styles.actions}>
      {running
        ? <><p className={styles.status} role="status">{t(state.attempt === 1 ? 'builder.aiCommand.working' : 'forms.aiRepairing')}</p>
          <Button type="button" variant="secondary" onClick={cancel}>{t('forms.aiStop')}</Button></>
        : <Button type="submit" disabled={Boolean(draftBlocked) || tooManySelected || !instruction.trim()}>{t('forms.aiGenerate')}</Button>}
    </div>
  </form>
}

export function AiEditCommand(props: AiEditProps) {
  const { scope, t } = props
  const [openScope, setOpenScope] = useState<CommandScope>()
  const dialog = useRef<HTMLDivElement>(null)
  const open = useEffectEvent(() => setOpenScope({ ...scope }))
  useEffect(() => {
    if (openScope) return
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey || event.altKey
        || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k'
        || !(event.target instanceof Element) || event.target.closest('[role="dialog"], [role="menu"], [role="listbox"], [data-dragging]')) return
      event.preventDefault()
      open()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [openScope])
  return <Dialog.Root open={Boolean(openScope)} onOpenChange={visible => setOpenScope(visible ? { ...scope } : undefined)}>
    <Dialog.Trigger asChild><Button variant="secondary" className={styles.trigger} aria-label={t('builder.aiCommand.title')}
      title={t('builder.aiCommand.title')} aria-keyshortcuts="Meta+K Control+K">
      <StarIcon width={16} height={16} /><span className={styles.fullLabel}>{t('builder.aiCommand.title')}</span>
      <span className={styles.compactLabel} aria-hidden="true">AI</span>
    </Button></Dialog.Trigger>
    <Dialog.Content className={styles.dialog} portalContainer={document.body} ref={dialog} onOpenAutoFocus={event => {
      const field = dialog.current?.querySelector('textarea')
      if (field) { event.preventDefault(); field.focus() }
    }}>
      <header className={styles.header}>
        <div>
          <Dialog.Title>{t('builder.aiCommand.title')}</Dialog.Title>
          <Dialog.Description>{openScope?.selection.length
            ? t('builder.aiCommand.scopeSelected', { count: openScope.selection.length }) : t('builder.aiCommand.scopeForm')}</Dialog.Description>
        </div>
        <Dialog.Close asChild><IconButton label={t('builder.closePanel')}><CloseIcon width={19} height={19} /></IconButton></Dialog.Close>
      </header>
      {openScope && <AiEditBody {...props} scope={openScope} close={() => {
        setOpenScope(current => current === openScope ? undefined : current)
      }} />}
    </Dialog.Content>
  </Dialog.Root>
}
