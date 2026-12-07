import { approvedAiFormSchema } from '@wrongform/builder-react/ai'
import type { ApprovedAiForm } from '@wrongform/builder-react/ai'
import { readServerEvents } from '@wrongform/plugin-sdk'
import { digitizeJobId, digitizeJobProgress, documentPdfSourceMaxBytes, readFormJson, WrongformApiError } from '@wrongform/sdk'
import type { DigitizeJobProgress, WrongformClient } from '@wrongform/sdk'
import { Button, Field, FileIcon, Select } from '@wrongform/ui'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { RequestError, useApi, useCreationKey } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { ProposalPreview } from './ai-proposal-preview.js'
import type { Proposal } from './ai-proposal-preview.js'
import { forgetDigitizeJob } from './digitize-session.js'
import type { DigitizeApproval } from './digitize-session.js'

type State = { kind: 'idle' } | { kind: 'uploading' } | { kind: 'scanning' }
  | { kind: 'working'; progress: DigitizeJobProgress | null }
  | { kind: 'preview'; proposal: Proposal } | { kind: 'error'; error: unknown }

const errorMessages: ReadonlyMap<string, Message> = new Map([
  ['validation.digitize_source', 'forms.digitizeInvalid'],
  ['validation.digitize_file_rejected', 'forms.digitizeRejected'],
  ['validation.digitize_empty', 'forms.digitizeEmpty'],
  ['ai.provider_unavailable', 'forms.aiProviderMissing'],
  ['quota.ai_tokens', 'forms.aiQuota'],
  ['ai.proposal_invalid', 'forms.aiInvalidProposal'],
  ['ai.provider_failed', 'forms.aiProviderFailed'],
])

function readSavedJob(key: string | undefined) {
  if (!key) return
  try { return digitizeJobId.safeParse(sessionStorage.getItem(key)).data } catch { return }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

async function* watchJob(client: WrongformClient, job: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const response = await client.digitizeJobEvents(job, signal)
    for await (const event of readServerEvents(response)) {
      if (event.type === 'error') {
        const problem: unknown = JSON.parse(event.data)
        const code = typeof problem === 'object' && problem !== null && 'code' in problem && typeof problem.code === 'string'
          ? problem.code : 'ai.digitize_progress_failed'
        throw new WrongformApiError(200, code)
      }
      if (event.type !== 'progress') continue
      const progress = digitizeJobProgress.parse(JSON.parse(event.data))
      if (progress.id !== job) throw new Error('Digitization progress did not match the job')
      yield progress
      if (progress.status === 'ready' || progress.status === 'failed') return
    }
    await delay(500)
  }
}

export default function DigitizeDialog({ workspaceId, storageKey, disabled, onApproval }: {
  readonly workspaceId: string | undefined
  readonly storageKey: string | undefined
  readonly disabled: boolean
  readonly onApproval: (approval: DigitizeApproval | undefined) => void
}) {
  const { t, locale } = useMessages()
  const fileInput = useId()
  const client = useApi()
  const keyFor = useCreationKey()
  const [formLocale, setFormLocale] = useState(locale)
  const [selected, setSelected] = useState<{ file: File; key: string }>()
  const [job, setJob] = useState(() => readSavedJob(storageKey))
  const approvePreview = useCallback((proposal: ApprovedAiForm | undefined) => {
    onApproval(proposal && job ? { jobId: job, proposal } : undefined)
  }, [job, onApproval])
  const [state, setState] = useState<State>({ kind: 'idle' })
  const pending = useRef<AbortController | null>(null)
  const retryNumber = useRef(0)
  useEffect(() => () => pending.current?.abort(), [])
  const observing = state.kind === 'uploading' || state.kind === 'scanning' || state.kind === 'working'
  const locked = observing || disabled
  const progress = state.kind === 'working' ? state.progress : null
  const failure = state.kind === 'error' && state.error instanceof WrongformApiError ? state.error.code : undefined
  const errorMessage = failure ? errorMessages.get(failure) : undefined

  function selectFile(file: File | undefined) {
    if (!file || locked) return
    onApproval(undefined)
    setJob(undefined)
    forgetDigitizeJob(storageKey)
    if (!/\.pdf$/iu.test(file.name) || file.size < 1 || file.size > documentPdfSourceMaxBytes) {
      setSelected(undefined)
      setState({ kind: 'error', error: new WrongformApiError(422, 'validation.digitize_source') })
      return
    }
    setSelected({ file, key: crypto.randomUUID() })
    setState({ kind: 'idle' })
  }

  async function observe(id: string, signal: AbortSignal) {
    setState({ kind: 'working', progress: null })
    for await (const progress of watchJob(client, id, signal)) {
      signal.throwIfAborted()
      if (progress.status === 'failed') {
        retryNumber.current++
        setJob(undefined)
        forgetDigitizeJob(storageKey)
        throw new WrongformApiError(200, progress.failureCode ?? 'ai.provider_failed')
      }
      setState({ kind: 'working', progress })
    }
    signal.throwIfAborted()
    const { result } = await client.digitizeJob(id, signal)
    if (!result) throw new Error('Digitization did not return a proposal')
    const { base, transaction } = result.proposal
    const approval = approvedAiFormSchema.parse({ base, transaction })
    const preview = readFormJson(JSON.stringify(result.proposal.preview))
    if (!preview) throw new Error('The digitized form preview is invalid')
    signal.throwIfAborted()
    setState({ kind: 'preview', proposal: { approval, preview, capturedAt: new Date().toISOString() } })
  }

  async function start() {
    if (pending.current || disabled || !workspaceId || (!job && !selected)) return
    const controller = new AbortController()
    pending.current = controller
    onApproval(undefined)
    try {
      let id = job
      if (!id && selected) {
        setState({ kind: 'uploading' })
        let source = await client.uploadDigitizePdfSource(workspaceId, selected.file, selected.key, controller.signal)
        while (source.status === 'quarantined') {
          setState({ kind: 'scanning' })
          await delay(1_200)
          controller.signal.throwIfAborted()
          source = await client.digitizePdfSource(workspaceId, source.fileId, controller.signal)
        }
        if (source.status !== 'clean') throw new WrongformApiError(422, 'validation.digitize_file_rejected')
        const input = { workspaceId, fileId: source.fileId, locale: formLocale }
        const accepted = await client.startDigitizeJob(input, keyFor({ ...input, attempt: retryNumber.current }), controller.signal)
        controller.signal.throwIfAborted()
        id = accepted.id
        setJob(id)
        if (storageKey) {
          try { sessionStorage.setItem(storageKey, id) } catch { /* The server job remains available without session storage. */ }
        }
      }
      if (id) await observe(id, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof WrongformApiError && error.code === 'ai.not_found') {
        setJob(undefined)
        forgetDigitizeJob(storageKey)
      }
      setState({ kind: 'error', error })
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }

  function stopWatching() {
    pending.current?.abort()
    pending.current = null
    setState({ kind: 'idle' })
  }

  const phase = state.kind === 'uploading' ? 'forms.digitizeUploading'
    : state.kind === 'scanning' ? 'forms.digitizeScanning' : 'forms.digitizeWorking'
  return <section className="grid min-w-0 items-start gap-4 min-[54rem]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
    <div className="grid min-w-0 gap-4">
      <label htmlFor={fileInput} className="grid min-w-0 cursor-pointer gap-3 rounded-xl border border-dashed border-(--wf-color-border) bg-(--wf-color-background) p-4 transition-colors hover:border-(--wf-color-primary) focus-within:ring-2 focus-within:ring-(--wf-color-primary) has-[:disabled]:cursor-default"
        onDragOver={event => {
          event.preventDefault()
          event.dataTransfer.dropEffect = locked ? 'none' : 'copy'
        }} onDrop={event => {
          event.preventDefault()
          selectFile(event.dataTransfer.files[0])
        }}>
        <input id={fileInput} type="file" accept=".pdf,application/pdf" disabled={locked} className="sr-only"
          onChange={event => {
            selectFile(event.currentTarget.files?.[0])
            event.currentTarget.value = ''
          }} />
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface)">
            <FileIcon width={20} height={20} />
          </span>
          <span className="min-w-0">
            <span className="block min-w-0 break-words text-sm font-semibold">{selected?.file.name ?? t('forms.digitizePickFile')}</span>
            <span className="mt-1 block text-xs text-(--wf-color-muted)">{t('forms.digitizeFileLimits')}</span>
          </span>
        </span>
      </label>
      <Field label={t('forms.aiLocale')}>{control => <Select triggerProps={control} disabled={locked || Boolean(job)}
        value={formLocale} options={[{ value: 'en', label: 'English' }, { value: 'tr', label: 'Türkçe' }]} onValueChange={value => {
          if (value === 'tr' || value === 'en') setFormLocale(value)
        }} />}</Field>
      {state.kind === 'error' && (errorMessage
        ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t(errorMessage)}</p>
        : <RequestError error={state.error} />)}
      {observing && <div className="grid gap-2 rounded-lg border border-(--wf-color-border) p-3">
        <p role="status" className="m-0 text-sm font-medium">{progress?.totalPages
          ? t('forms.digitizePages', { done: progress.processedPages, total: progress.totalPages }) : t(phase)}</p>
        {progress?.totalPages && <progress className="h-2 w-full accent-(--wf-color-primary)" value={progress.processedPages}
          max={progress.totalPages} aria-label={t('forms.digitizeProgress')} />}
      </div>}
      <div className="flex flex-wrap gap-2">
        {observing ? <Button type="button" variant="secondary" onClick={stopWatching}>{t('forms.digitizePauseView')}</Button>
          : state.kind !== 'preview' && <Button type="button" variant="secondary" disabled={disabled || !workspaceId || (!selected && !job)}
            onClick={() => void start()}>{t(job ? 'forms.digitizeResume' : 'forms.digitizeStart')}</Button>}
      </div>
    </div>
    {state.kind === 'preview' ? <ProposalPreview key={state.proposal.approval.transaction.txId} proposal={state.proposal} onApproval={approvePreview} />
      : <div className="rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
        <h3 className="m-0 text-base font-semibold">{t('forms.aiPreview')}</h3>
        <p className="mb-0 mt-2 text-sm text-(--wf-color-muted)">{t('forms.digitizePreviewHint')}</p>
      </div>}
  </section>
}
