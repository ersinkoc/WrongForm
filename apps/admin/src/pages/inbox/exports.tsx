import { WrongformApiError } from '@wrongform/sdk'
import type { Cond, ExportFormat, QueryField, ResponseExport, ResponseExportRequest, ResponseExportsPage } from '@wrongform/sdk'
import { Badge, Button, Checkbox, Dialog, Field, IconButton, RadioGroup, Select, Skeleton, Tabs } from '@wrongform/ui'
import { CloseIcon, FileIcon } from '@wrongform/ui/icons'
import { useEffect, useId, useState } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey } from '../../api.js'
import type { Resource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { downloadPrivateContent } from '../../private-download.js'
import { ScheduledExports } from './export-schedules.js'

interface ExportOptions {
  readonly formId: string
  readonly filter?: Cond
  readonly ids?: readonly string[]
  readonly columns: readonly QueryField[]
  readonly selectedExport?: string
  readonly onRequested?: (id: string) => void
}

const formatTitle = { csv: 'CSV', json: 'JSON', xlsx: 'XLSX', zip: 'ZIP' } as const
const formatLabels = { csv: 'export.csv', json: 'export.json', xlsx: 'export.xlsx', zip: 'export.zip' } as const satisfies Record<ExportFormat, Message>
const exportRunning = (job: ResponseExport) => job.status === 'queued' || job.status === 'running'
const noTransformer = 'none'

export function ResponseExports({ onClose, ...options }: ExportOptions & { readonly onClose?: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(options.selectedExport !== undefined)
  return <Dialog.Root open={open} onOpenChange={value => {
    setOpen(value)
    if (!value) onClose?.()
  }}>
    <Dialog.Trigger asChild><Button variant="secondary"><FileIcon width={16} height={16} />
      {t(options.ids ? 'export.selection' : 'export.trigger')}
    </Button></Dialog.Trigger>
    {open && <ExportDialog {...options} />}
  </Dialog.Root>
}

function useExportHistory(formId: string, cursor: string | null, revision: number, focusId: string | undefined) {
  const client = useApi()
  const [history, setHistory] = useState<Resource<ResponseExportsPage>>({ kind: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let next: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const result = await client.responseExports(formId, cursor, signal)
        const target = focusId && !result.items.some(item => item.id === focusId) ? await client.responseExport(focusId, signal) : undefined
        if (signal.aborted) return
        const value = target && target.formId === formId ? { ...result, items: [target, ...result.items] } : result
        setHistory({ kind: 'ready', value })
        if (value.items.some(exportRunning)) next = setTimeout(() => { void read() }, 1_000)
      } catch (error) {
        if (!signal.aborted) setHistory({ kind: 'error', error })
      }
    }
    void read()
    return () => { controller.abort(); clearTimeout(next) }
  }, [client, formId, cursor, revision, focusId])
  return history
}

function ExportDialog({ formId, ids, filter, columns, selectedExport, onRequested }: ExportOptions) {
  const { t, locale } = useMessages()
  const client = useApi()
  const action = useAction()
  const makeKey = useCreationKey()
  const [formatChoice, setFormat] = useState<ExportFormat>('xlsx')
  const [visibleColumns, setVisibleColumns] = useState(false)
  const [tables, setTables] = useState(false)
  const [files, setFiles] = useState(false)
  const [bom, setBom] = useState(false)
  const [transformer, setTransformer] = useState(noTransformer)
  const [startNumber, setStartNumber] = useState(0)
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const [revision, setRevision] = useState(0)
  const [focusId, setFocusId] = useState(selectedExport)
  const [tab, setTab] = useState('manual')
  const [visitedSchedules, setVisitedSchedules] = useState(false)
  const [retryAt, setRetryAt] = useState<number | null>(null)
  const historyTitle = useId()
  const history = useExportHistory(formId, cursors.at(-1) ?? null, revision, focusId)
  const recent = history.kind === 'ready' ? history.value : undefined
  const formats = recent?.formats ?? []
  const format = formats.includes(formatChoice) ? formatChoice : formats[0]
  const transformers = recent?.transformers ?? []
  const transformerMissing = transformer !== noTransformer && !transformers.some(({ id }) => id === transformer)

  useEffect(() => {
    if (retryAt === null) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      const delay = retryAt - Date.now()
      if (delay <= 0) setRetryAt(null)
      else timer = setTimeout(release, Math.min(delay, 2_147_483_647))
    }
    release()
    return () => clearTimeout(timer)
  }, [retryAt])

  function startExport() {
    if (!format || transformerMissing || retryAt !== null) return
    const input: ResponseExportRequest = {
      format, ...(ids && { ids: [...ids] }), ...(filter && { filter }),
      ...(visibleColumns && columns.length && { columns: [...columns] }),
      ...(tables && (format === 'xlsx' || format === 'zip') && { repeat: 'tables' }),
      ...(files && format === 'zip' && { includeFiles: true }), ...(bom && (format === 'csv' || format === 'zip') && { bom: true }),
      ...(transformer !== noTransformer && { transformer }),
    }
    void action.run(async () => {
      const created = await client.createResponseExport(formId, input, makeKey([startNumber, input])).catch((failure: unknown) => {
        if (!(failure instanceof WrongformApiError) || !failure.retryAfterSeconds) throw failure
        const deadline = Date.now() + failure.retryAfterSeconds * 1_000
        if (!Number.isFinite(new Date(deadline).getTime())) throw failure
        setRetryAt(deadline)
        return null
      })
      if (created === null) return
      setFocusId(created.id)
      onRequested?.(created.id)
      setStartNumber(number => number + 1)
      setCursors([null])
      setRevision(value => value + 1)
    })
  }

  const description = ids ? t('export.selectedScope', { count: ids.length }) : t(filter ? 'export.filteredScope' : 'export.allScope')
  const manual = <>
    {format && <form className="grid gap-4 border-b border-(--wf-color-border) pb-5" aria-busy={action.busy}
      onSubmit={event => { event.preventDefault(); startExport() }}>
      <RadioGroup aria-label={t('export.format')} value={format} disabled={action.busy} appearance="buttons" columns={2}
        options={formats.map(value => ({ value, label: t(formatLabels[value]) }))}
        onValueChange={value => { const choice = formats.find(option => option === value); if (choice) setFormat(choice) }} />
      <details className="rounded-xl bg-(--wf-color-background) px-3 py-2.5 text-sm">
        <summary className="cursor-pointer font-medium">{t('export.options')}</summary>
        <div className="mt-3 grid gap-2">
          {columns.length > 0 && <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox checked={visibleColumns} disabled={action.busy} onCheckedChange={value => setVisibleColumns(value === true)} />
            {t('export.visibleColumns')}
          </label>}
          {(format === 'xlsx' || format === 'zip') && <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox checked={tables} disabled={action.busy} onCheckedChange={value => setTables(value === true)} />
            {t('export.repeatTables')}
          </label>}
          {format === 'zip' && <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox checked={files} disabled={action.busy} onCheckedChange={value => setFiles(value === true)} />
            {t('export.files')}
          </label>}
          {(format === 'csv' || format === 'zip') && <label className="flex cursor-pointer items-center gap-2.5">
            <Checkbox checked={bom} disabled={action.busy} onCheckedChange={value => setBom(value === true)} />
            {t('export.bom')}
          </label>}
          {(transformers.length > 0 || transformerMissing) && <Field label={t('export.transformer')}
            {...(transformerMissing && { error: t('export.transformerUnavailable') })}>{control =>
              <Select triggerProps={control} disabled={action.busy} value={transformer} onValueChange={setTransformer}
                options={[{ value: noTransformer, label: t('export.noTransformer') },
                  ...transformers.map(({ id, name }) => ({ value: id, label: name })),
                  ...(transformerMissing ? [{ value: transformer, label: t('export.transformerUnavailable'), disabled: true }] : [])]} />
            }</Field>}
        </div>
      </details>
      <RequestError error={action.error} />
      {retryAt !== null && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">
        {t('export.retryAt', { time: new Intl.DateTimeFormat(locale, { timeStyle: 'medium' }).format(retryAt) })}
      </p>}
      <Button className="justify-self-end" type="submit" disabled={action.busy || transformerMissing || retryAt !== null}>
        {t(action.busy ? 'export.creating' : 'export.create')}
      </Button>
    </form>}
    {recent && formats.length === 0 && <p className="m-0 rounded-xl bg-(--wf-color-background) p-3 text-sm text-(--wf-color-muted)">{t('export.unavailable')}</p>}
    <section aria-labelledby={historyTitle} className="grid min-w-0 gap-2.5">
      <h3 id={historyTitle} className="m-0 text-sm font-semibold">{t('export.history')}</h3>
      {history.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className="h-14 rounded-xl" /></div>}
      {history.kind === 'error' && <div className="grid justify-items-start gap-2">
        <RequestError error={history.error} /><Button variant="secondary" onClick={() => setRevision(value => value + 1)}>{t('app.retry')}</Button>
      </div>}
      {recent && (recent.items.length === 0
        ? <p className="m-0 py-2 text-sm text-(--wf-color-muted)">{t('export.empty')}</p>
        : <ul className="m-0 grid list-none gap-2 p-0">{recent.items.map(job => <ExportHistoryRow key={job.id} job={job} highlighted={job.id === focusId} />)}</ul>)}
      {recent && (cursors.length > 1 || recent.nextCursor) && <nav className="flex flex-wrap justify-end gap-2" aria-label={t('export.history')}>
        {cursors.length > 1 && <Button variant="secondary" onClick={() => setCursors(value => value.slice(0, -1))}>{t('inbox.previous')}</Button>}
        {recent.nextCursor && <Button variant="secondary" onClick={() => setCursors(value => [...value, recent.nextCursor])}>{t('inbox.next')}</Button>}
      </nav>}
    </section>
  </>
  return <Dialog.Content className="min-w-0 [inline-size:min(40rem,calc(100%_-_2rem))]!"
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (action.busy) event.preventDefault() }}>
    <header className="flex items-start justify-between gap-4">
      <div className="grid gap-1.5">
        <Dialog.Title>{t('export.title')}</Dialog.Title>
        <Dialog.Description>{tab === 'schedules' ? t('exportSchedule.description') : description}</Dialog.Description>
      </div>
      <Dialog.Close asChild><IconButton label={t('export.close')} disabled={action.busy}><CloseIcon /></IconButton></Dialog.Close>
    </header>
    {ids ? manual : <Tabs.Root value={tab} activationMode="manual" className="grid min-w-0 gap-4"
      onValueChange={value => { setTab(value); if (value === 'schedules') setVisitedSchedules(true) }}>
      <Tabs.List aria-label={t('export.title')}>
        <Tabs.Trigger value="manual">{t('exportSchedule.once')}</Tabs.Trigger>
        <Tabs.Trigger value="schedules" disabled={action.busy}>{t('exportSchedule.tab')}</Tabs.Trigger>
      </Tabs.List>
      <Tabs.Content value="manual" className="grid min-w-0 gap-4 p-0!">{manual}</Tabs.Content>
      <Tabs.Content value="schedules" forceMount className="min-w-0 p-0! data-[state=inactive]:hidden">
        {visitedSchedules && <ScheduledExports formId={formId} formats={formats} {...(filter && { filter })} columns={columns} />}
      </Tabs.Content>
    </Tabs.Root>}
  </Dialog.Content>
}

function ExportHistoryRow({ job, highlighted }: { readonly job: ResponseExport; readonly highlighted: boolean }) {
  const { t, locale } = useMessages()
  const tenantId = useActiveTenantId()
  const download = useAction()
  const expired = job.status === 'ready' && (!job.expiresAt || Date.parse(job.expiresAt) <= Date.now())
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const state = expired ? 'export.expired' : job.status === 'ready' ? 'export.ready' : job.status === 'failed' ? 'export.failed'
    : job.status === 'running' ? 'export.running' : 'export.queued'
  function downloadFile() {
    void download.run(() => downloadPrivateContent(`/api/v1/exports/${encodeURIComponent(job.id)}/content`, tenantId))
  }
  return <li data-highlighted={highlighted} className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3 data-[highlighted=true]:border-(--wf-color-primary)/45">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--wf-color-background)" aria-hidden="true"><FileIcon width={16} height={16} /></span>
        <div className="grid min-w-0 gap-0.5">
          <span className="text-sm font-semibold">{formatTitle[job.format]}</span>
          <time className="text-xs text-(--wf-color-muted)" dateTime={job.createdAt}>{date.format(new Date(job.createdAt))}</time>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={job.status === 'failed' ? 'danger' : job.status === 'ready' && !expired ? 'success' : 'neutral'}>{t(state)}</Badge>
        {job.status === 'ready' && !expired && <Button variant="secondary" disabled={download.busy} onClick={downloadFile}>{t('export.download')}</Button>}
      </div>
    </div>
    {job.status === 'running' && <p className="m-0 text-xs text-(--wf-color-muted)" role="status">{t('export.processed', { count: job.processedCount })}</p>}
    {job.status === 'ready' && job.rowCount !== null && <p className="m-0 text-xs text-(--wf-color-muted)" role="status">{t('export.rows', { count: job.rowCount })}</p>}
    {job.status === 'failed' && <p className="m-0 text-xs text-(--wf-color-muted)">{t(job.failureCode === 'auth.forbidden' ? 'error.forbidden'
      : job.failureCode === 'quota.storage' ? 'error.storageQuota'
      : job.failureCode === 'export.transform_failed' ? 'export.transformFailed' : 'export.createAgain')}</p>}
    <RequestError error={download.error} />
  </li>
}
