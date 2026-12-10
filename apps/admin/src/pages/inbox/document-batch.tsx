import { WrongformApiError } from '@wrongform/sdk'
import type { Cond, DocumentBatchInput, DocumentBatchStatus } from '@wrongform/sdk'
import { Button, Dialog, IconButton, RadioGroup } from '@wrongform/ui'
import { CloseIcon, FileIcon } from '@wrongform/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useWorkspacePermission } from '../../api.js'
import type { Resource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { downloadPrivateContent } from '../../private-download.js'

type BatchSelection = { readonly submissionIds: readonly string[] } | { readonly filter: Cond }

export function useDocumentBatchPermission(workspaceId: string | undefined) {
  const read = useWorkspacePermission('documents:read', workspaceId)
  const generate = useWorkspacePermission('documents:generate', workspaceId)
  return read && generate
}

export function DocumentBatchAction({ formId, selection, onRequested }: {
  readonly formId: string
  readonly selection: BatchSelection
  readonly onRequested: (id: string) => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const action = useAction()
  const selected = 'submissionIds' in selection
  return <Dialog.Root open={open} onOpenChange={value => { if (!action.busy) setOpen(value) }}>
    <Dialog.Trigger asChild><Button variant="secondary">
      <FileIcon width={16} height={16} />{t(selected ? 'documentBatch.selectedAction' : 'documentBatch.filteredAction')}
    </Button></Dialog.Trigger>
    {open && <DocumentBatchOptions formId={formId} selection={selection} action={action} onRequested={id => {
      onRequested(id)
      setOpen(false)
    }} />}
  </Dialog.Root>
}

function DocumentBatchOptions({ formId, selection, action, onRequested }: {
  readonly formId: string
  readonly selection: BatchSelection
  readonly action: ReturnType<typeof useAction>
  readonly onRequested: (id: string) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const makeKey = useCreationKey()
  const [format, setFormat] = useState('pdf')
  const request = useRef<AbortController>(null)
  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    return () => { controller.abort() }
  }, [])
  const description = 'submissionIds' in selection
    ? t('documentBatch.selectedScope', { count: selection.submissionIds.length }) : t('documentBatch.filteredScope')
  function createBatch() {
    const input: DocumentBatchInput = { formId, merge: format === 'pdf',
      ...('submissionIds' in selection ? { submissionIds: [...selection.submissionIds] } : selection) }
    void action.run(async () => {
      const signal = request.current?.signal
      const batch = await client.createDocumentBatch(input, makeKey(input), signal)
      if (!signal?.aborted) onRequested(batch.id)
    })
  }
  return <Dialog.Content className="grid gap-5">
    <header className="grid gap-1">
      <Dialog.Title>{t('documentBatch.title')}</Dialog.Title>
      <Dialog.Description>{description}</Dialog.Description>
    </header>
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); createBatch() }}>
      <RadioGroup aria-label={t('documentBatch.format')} value={format} onValueChange={setFormat} disabled={action.busy}
        columns={2} appearance="buttons" options={[
          { value: 'pdf', label: t('documentBatch.pdf') },
          { value: 'zip', label: t('documentBatch.zip') },
        ]} />
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={action.busy}>{t('documentBatch.create')}</Button>
      </div>
    </form>
  </Dialog.Content>
}

export function DocumentBatchNotice({ id, formId, onDismiss }: {
  readonly id: string
  readonly formId: string
  readonly onDismiss: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const tenantId = useActiveTenantId()
  const download = useAction()
  const [status, setStatus] = useState<Resource<DocumentBatchStatus>>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let next: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const batch = await client.documentBatch(id, signal)
        if (signal.aborted) return
        if (batch.formId !== formId) {
          setStatus({ kind: 'error', error: new WrongformApiError(404, 'job.not_found') })
          return
        }
        setStatus({ kind: 'ready', value: batch })
        if (batch.status === 'queued') next = setTimeout(() => { void read() }, 1_000)
      } catch (error) {
        if (!signal.aborted) setStatus({ kind: 'error', error })
      }
    }
    void read()
    return () => { controller.abort(); clearTimeout(next) }
  }, [attempt, client, formId, id])

  function downloadBatch() {
    void download.run(() => downloadPrivateContent(`/api/v1/document-batches/${encodeURIComponent(id)}/content`, tenantId))
  }

  const batch = status.kind === 'ready' ? status.value : undefined
  return <section aria-label={t('documentBatch.title')} className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) bg-(--wf-color-surface) p-4">
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <h2 className="m-0 text-sm font-semibold">{t('documentBatch.title')}</h2>
        {status.kind === 'loading' && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('app.loading')}</p>}
        {batch && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">
          {batch.status === 'queued' ? t('documentBatch.progress', { completed: batch.completed, total: batch.total }) :
            t(batch.status === 'ready' ? 'documentBatch.ready' : 'documentBatch.failed')}
        </p>}
      </div>
      <IconButton label={t('documentBatch.dismiss')} onClick={onDismiss}><CloseIcon width={16} height={16} /></IconButton>
    </div>
    {batch?.status === 'queued' && <progress aria-label={t('documentBatch.title')} className="h-1.5 w-full accent-(--wf-color-primary)"
      max={batch.total} value={batch.completed} />}
    {batch?.status === 'ready' && <div>
      <Button variant="secondary" disabled={download.busy} onClick={downloadBatch}>{t('documentBatch.download')}</Button>
      <RequestError error={download.error} />
    </div>}
    {status.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={status.error} />
      <Button variant="secondary" onClick={() => { setStatus({ kind: 'loading' }); setAttempt(value => value + 1) }}>{t('app.retry')}</Button>
    </div>}
  </section>
}
