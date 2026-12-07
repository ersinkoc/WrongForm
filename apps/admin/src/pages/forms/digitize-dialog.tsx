import { approvedAiFormSchema } from '@wrongform/builder-react/ai'
import type { ApprovedAiForm } from '@wrongform/builder-react/ai'
import { readServerEvents } from '@wrongform/plugin-sdk'
import { digitizeDocxMaxBytes, digitizeImageMaxPages, digitizeJobId, digitizeJobProgress, documentPdfSourceMaxBytes, privateImageMaxBytes, readFormJson, WrongformApiError } from '@wrongform/sdk'
import type { DigitizeJobProgress, WrongformClient } from '@wrongform/sdk'
import { Button, ChevronDownIcon, CloseIcon, Field, FileIcon, IconButton, Select } from '@wrongform/ui'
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

type LocalPage = { readonly file: File; readonly key: string }
type Selection = { readonly kind: 'pdf' | 'docx'; readonly page: LocalPage } | { readonly kind: 'images'; readonly pages: readonly LocalPage[] }
const imageTypes = new Map([['png', 'image/png'], ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'], ['webp', 'image/webp']])

function scannedPage(file: File): LocalPage | undefined {
  const mime = imageTypes.get(/\.([^.]+)$/u.exec(file.name.toLowerCase())?.[1] ?? '')
  if (!mime || (file.type && file.type !== mime) || file.size < 1 || file.size > privateImageMaxBytes) return
  return { file: file.type ? file : new File([file], file.name, { type: mime, lastModified: file.lastModified }), key: crypto.randomUUID() }
}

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
  const fileLimits = useId()
  const client = useApi()
  const keyFor = useCreationKey()
  const [formLocale, setFormLocale] = useState(locale)
  const [selected, setSelected] = useState<Selection>()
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
  const pages = selected?.kind === 'images' ? selected.pages : []

  function updateSelection(next: Selection | undefined) {
    onApproval(undefined)
    setJob(undefined)
    forgetDigitizeJob(storageKey)
    setSelected(next)
    setState({ kind: 'idle' })
  }

  function selectFiles(files: FileList | readonly File[] | null) {
    if (!files?.length || locked) return
    const [first] = files
    if (files.length === 1 && first && first.size > 0) {
      if (/\.pdf$/iu.test(first.name) && first.size <= documentPdfSourceMaxBytes) {
        updateSelection({ kind: 'pdf', page: { file: first, key: crypto.randomUUID() } })
        return
      }
      if (/\.docx$/iu.test(first.name) && first.size <= digitizeDocxMaxBytes) {
        updateSelection({ kind: 'docx', page: { file: first, key: crypto.randomUUID() } })
        return
      }
    }
    const added = Array.from(files, scannedPage)
    if (pages.length + added.length > digitizeImageMaxPages || !added.every(page => page !== undefined)) {
      onApproval(undefined)
      setState({ kind: 'error', error: new WrongformApiError(422, 'validation.digitize_source') })
      return
    }
    updateSelection({ kind: 'images', pages: [...pages, ...added] })
  }

  function movePage(index: number, target: number) {
    const page = pages[index]
    if (locked || !page || target < 0 || target >= pages.length) return
    updateSelection({ kind: 'images', pages: pages.toSpliced(index, 1).toSpliced(target, 0, page) })
  }

  function removePage(index: number) {
    const remaining = pages.toSpliced(index, 1)
    updateSelection(remaining.length ? { kind: 'images', pages: remaining } : undefined)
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

  async function uploadSelection(workspace: string, selection: Selection, signal: AbortSignal) {
    setState({ kind: 'uploading' })
    const pages = selection.kind === 'images' ? selection.pages : [selection.page]
    const upload = selection.kind === 'images' ? client.uploadDigitizeImageSource
      : selection.kind === 'pdf' ? client.uploadDigitizePdfSource : client.uploadDigitizeDocxSource
    const status = selection.kind === 'images' ? client.digitizeImageSource
      : selection.kind === 'pdf' ? client.digitizePdfSource : client.digitizeDocxSource
    const uploaded = []
    for (const { file, key } of pages) {
      signal.throwIfAborted()
      uploaded.push(await upload(workspace, file, key, signal))
    }
    let sources = uploaded
    while (true) {
      signal.throwIfAborted()
      if (sources.some(({ status }) => status === 'rejected')) throw new WrongformApiError(422, 'validation.digitize_file_rejected')
      if (sources.every(({ status }) => status === 'clean')) return sources.map(({ fileId }) => fileId)
      setState({ kind: 'scanning' })
      await delay(1_200)
      signal.throwIfAborted()
      sources = await Promise.all(sources.map(source => source.status !== 'quarantined' ? source : status(workspace, source.fileId, signal)))
    }
  }

  async function start() {
    if (pending.current || disabled || !workspaceId || (!job && !selected)) return
    const controller = new AbortController()
    pending.current = controller
    onApproval(undefined)
    try {
      let id = job
      if (!id && selected) {
        const ids = await uploadSelection(workspaceId, selected, controller.signal)
        const [fileId] = ids
        if (!fileId) throw new Error('Digitization requires a private source')
        const source = selected.kind === 'images' ? { imageIds: ids } : selected.kind === 'pdf' ? { fileId } : { docxId: fileId }
        const input = { workspaceId, locale: formLocale, ...source }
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
          selectFiles(event.dataTransfer.files)
        }}>
        <input id={fileInput} type="file" multiple accept=".pdf,.docx,.png,.jpeg,.jpg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp"
          aria-label={t('forms.digitizePickFile')} aria-describedby={fileLimits} disabled={locked} className="sr-only"
          onChange={event => {
            selectFiles(event.currentTarget.files)
            event.currentTarget.value = ''
          }} />
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface)">
            <FileIcon width={20} height={20} />
          </span>
          <span className="min-w-0">
            <span className="block min-w-0 break-words text-sm font-semibold">{selected && selected.kind !== 'images' ? selected.page.file.name : t(pages.length ? 'forms.digitizeAddPages' : 'forms.digitizePickFile')}</span>
            <span id={fileLimits} className="mt-1 block text-xs text-(--wf-color-muted)">{t('forms.digitizeFileLimits')}</span>
          </span>
        </span>
      </label>
      {pages.length > 0 && <div className="grid min-w-0 gap-2">
        <p className="m-0 text-sm font-medium">{t('forms.digitizePageOrder')}</p>
        <ol aria-label={t('forms.digitizePageOrder')} className="m-0 grid min-w-0 list-none gap-1 p-0">
          {pages.map(({ file, key }, index) => <li key={key}
            className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border border-(--wf-color-border) bg-(--wf-color-surface) px-2 py-1">
            <span className="grid size-7 place-items-center rounded-md bg-(--wf-color-background) text-xs font-medium tabular-nums">{index + 1}</span>
            <span className="min-w-0 break-words text-sm">{file.name}</span>
            <span className="flex">
              <IconButton title={t('forms.digitizeMoveEarlier', { name: file.name })} label={t('forms.digitizeMoveEarlier', { name: file.name })}
                disabled={locked} aria-disabled={index === 0} className="aria-disabled:opacity-40" onClick={() => movePage(index, index - 1)}>
                <ChevronDownIcon width={16} height={16} className="rotate-180" />
              </IconButton>
              <IconButton title={t('forms.digitizeMoveLater', { name: file.name })} label={t('forms.digitizeMoveLater', { name: file.name })}
                disabled={locked} aria-disabled={index === pages.length - 1} className="aria-disabled:opacity-40" onClick={() => movePage(index, index + 1)}>
                <ChevronDownIcon width={16} height={16} />
              </IconButton>
              <IconButton title={t('forms.digitizeRemovePage', { name: file.name })} label={t('forms.digitizeRemovePage', { name: file.name })}
                disabled={locked} onClick={() => removePage(index)}><CloseIcon width={16} height={16} /></IconButton>
            </span>
          </li>)}
        </ol>
      </div>}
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
