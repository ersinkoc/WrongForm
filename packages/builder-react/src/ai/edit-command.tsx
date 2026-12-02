import type { AiProposalSettled, BuilderRejection, NodeId, NodeRegistry, PageId, Transaction } from '@wrongform/builder-core'
import type { FormViewProps, createDesignEngine } from '@wrongform/renderer'
import { Button, CloseIcon, Dialog, Field, IconButton, StarIcon, Textarea } from '@wrongform/ui'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { readBuilderAiEvents } from './events.js'
import { GhostReview } from './ghost-review.js'
import type { AiReviewProposal } from './ghost-review.js'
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
  readonly submit: (tx: Transaction, onSettled: AiProposalSettled) => boolean
  readonly registry: NodeRegistry
  readonly engineRegistry: Parameters<typeof createDesignEngine>[1]
  readonly fieldRegistry: FormViewProps['registry']
  readonly t: FormViewProps['t']
  readonly settingsHref?: string
  readonly draftBlocked: 'pending' | 'offline' | 'unavailable' | undefined
}

type CommandState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly attempt: number }
  | { readonly kind: 'error'; readonly code: string }
  | { readonly kind: 'review'; readonly proposal: AiReviewProposal }

type SaveState =
  | { readonly kind: 'idle' | 'saving' | 'unavailable' }
  | { readonly kind: 'rejected'; readonly rejections: readonly BuilderRejection[] }

const messages = new Map([
  ['ai.provider_unavailable', 'forms.aiProviderMissing'],
  ['validation.ai_configuration', 'builder.aiCommand.providerConfiguration'],
  ['quota.ai_tokens', 'forms.aiQuota'],
  ['ai.timed_out', 'builder.aiCommand.timeout'],
  ['ai.proposal_invalid', 'forms.aiInvalidProposal'],
  ['ai.provider_failed', 'forms.aiProviderFailed'],
])

function errorCode(error: unknown) {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown'
}

function AiEditBody({ scope, request, submit, registry, engineRegistry, fieldRegistry, t, settingsHref, draftBlocked, close }: AiEditProps & {
  readonly close: () => void
}) {
  const [instruction, setInstruction] = useState('')
  const [state, setState] = useState<CommandState>({ kind: 'idle' })
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const pending = useRef<AbortController | null>(null)
  const reviewHeading = useRef<HTMLDivElement>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const reviewing = state.kind === 'review'
  useEffect(() => {
    if (reviewing) reviewHeading.current?.focus()
  }, [reviewing])

  const tooManySelected = scope.selection.length > 128
  const running = state.kind === 'running'
  const applying = save.kind === 'saving'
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
        if (event.type === 'proposal') {
          if (proposal || !event.original || event.transaction.source !== 'ai' || event.transaction.mode !== undefined) {
            throw new Error('Invalid edit proposal')
          }
          proposal = { original: event.original, preview: event.preview, transaction: event.transaction }
        }
      }
      if (!proposal) throw new Error('Missing edit proposal')
      if (!controller.signal.aborted) setState({ kind: 'review', proposal })
    } catch (error) {
      if (!controller.signal.aborted) setState({ kind: 'error', code: errorCode(error) })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  function cancel() {
    pending.current?.abort()
    pending.current = null
    setState({ kind: 'idle' })
  }

  function approve(tx: Transaction) {
    if (applying || draftBlocked) return
    setSave({ kind: 'saving' })
    const queued = submit(tx, receipt => {
      if (receipt?.rejected.length) setSave({ kind: 'rejected',
        rejections: receipt.rejected.map(entry => ({ ...entry, txId: tx.txId })) })
      else if (receipt?.applied.length) close()
      else setSave({ kind: 'unavailable' })
    })
    if (!queued) setSave({ kind: 'unavailable' })
  }

  return <>
    {draftBlocked && (draftBlocked !== 'pending' || !applying) && <p className={styles.status} role="status">{t(`builder.aiCommand.${draftBlocked}`)}</p>}
    {state.kind === 'review' ? <div ref={reviewHeading} tabIndex={-1} className={styles.review}>
      {save.kind === 'unavailable' && <p className={styles.error} role="alert">{t('builder.aiCommand.saveUnavailable')}</p>}
      <GhostReview proposal={state.proposal} registry={registry} engineRegistry={engineRegistry} fieldRegistry={fieldRegistry} t={t}
        {...(scope.pageId && { pageId: scope.pageId })} busy={applying} blocked={Boolean(draftBlocked)}
        {...(save.kind === 'rejected' && { rejections: save.rejections })} onApply={approve} />
      <Button variant="ghost" className={styles.restart} disabled={applying}
        onClick={() => { setSave({ kind: 'idle' }); setState({ kind: 'idle' }) }}>{t('builder.aiCommand.newRequest')}</Button>
    </div> : <form className={styles.prompt} onSubmit={event => { event.preventDefault(); void generate() }}>
      <Field label={t('builder.aiCommand.instruction')}>{control => <Textarea {...control} rows={4} maxLength={6_000}
        placeholder={t('builder.aiCommand.example')} value={instruction} disabled={running}
        onChange={event => { setInstruction(event.currentTarget.value); setState({ kind: 'idle' }) }} />}</Field>
      {tooManySelected && <p className={styles.error} role="alert">{t('builder.aiCommand.selectionLimit')}</p>}
      {failure && <div className={styles.message}>
        <p role="alert" className={styles.error}>{t(messages.get(failure) ?? 'builder.aiCommand.failed')}</p>
        {settingsHref && (failure === 'ai.provider_unavailable' || failure === 'validation.ai_configuration')
          && <a href={settingsHref}>{t('navigation.ai')}</a>}
      </div>}
      <div className={styles.actions}>
        {running
          ? <><p className={styles.status} role="status">{t(state.attempt === 1 ? 'builder.aiCommand.working' : 'forms.aiRepairing')}</p>
            <Button type="button" variant="secondary" onClick={cancel}>{t('forms.aiStop')}</Button></>
          : <Button type="submit" disabled={Boolean(draftBlocked) || tooManySelected || !instruction.trim()}>{t('forms.aiGenerate')}</Button>}
      </div>
    </form>}
  </>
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
