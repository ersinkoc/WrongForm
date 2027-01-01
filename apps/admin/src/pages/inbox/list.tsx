import type { Cond, InboxActionDescriptor, InboxPaymentStatus, Query, QueryField, Revision, SavedView, SubmissionBulkResult, SubmissionListItem, SubmissionQueryField, SubmissionsPage } from '@wrongform/sdk'
import { defaultSubmissionColumns } from '@wrongform/sdk'
import { Button, Checkbox, EmptyState, Field, Popover, Select, Skeleton, Table } from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import type { RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useActiveTenantId, useApi, useResource, useTenantPermissions, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { WorkflowInboxFilter } from '@wrongform/sdk'
import { PageHeading } from '../../page-heading.js'
import { formInboxPattern, matchPath, navigate, useRoute } from '../../router.js'
import { FormCrumbs, FormTabs } from '../forms/form-tabs.js'
import { AskPanel } from './ask-panel.js'
import { BulkActions } from './bulk.js'
import { DocumentBatchAction, DocumentBatchNotice, useDocumentBatchPermission } from './document-batch.js'
import { SubmissionDrawer } from './detail.js'
import { ExportNotices } from './export-notices.js'
import { ResponseExports } from './exports.js'
import { FilterDialog } from './filter.js'
import { NewResponses, useResponseNotices } from './live-responses.js'
import { PaymentStatusBadge, paymentLabels } from './payment-panel.js'
import { PluginActions } from './plugin-actions.js'
import { answerText, ResponseStatus, useFieldLabel } from './response-display.js'
import { SavedViewControls } from './views.js'
import styles from './list.module.css'

const defaultColumns: QueryField[] = [...defaultSubmissionColumns]
const answerKinds: ReadonlySet<SubmissionQueryField['kind']> = new Set(['text', 'textList', 'email', 'number', 'date', 'timestamp'])
const allStatuses = '$all'
const paymentStatuses = Object.keys(paymentLabels) as InboxPaymentStatus[]

/** Shows the first answers, and the sender's email only when a response has one. */
function summaryColumns({ fields, items }: SubmissionsPage): QueryField[] {
  const answers = fields.filter(({ field, kind }) => field.startsWith('values.') && !field.endsWith('.$count') && answerKinds.has(kind))
    .slice(0, 3).map(({ field }) => field)
  if (!answers.length) return defaultColumns
  return [...defaultColumns.filter(field => field !== 'respondentEmail' || items.some(row => row.respondentEmail)), ...answers]
}

export default function FormInbox() {
  const client = useApi()
  const { t } = useMessages()
  const { pathname, searchParams } = useRoute()
  const tenant = useActiveTenantId()
  const id = matchPath(formInboxPattern, pathname)?.formId ?? ''
  const viewCandidate = searchParams.get('view')
  const linkedViewId = viewCandidate && /^svw_[0-9A-HJKMNP-TV-Z]{26}$/u.test(viewCandidate) ? viewCandidate : undefined
  const loadLinkedView = useCallback(async (signal: AbortSignal) => {
    if (!linkedViewId) return
    const view = await client.savedView(id, linkedViewId, signal)
    if (view.value.id !== linkedViewId || view.value.formId !== id) throw new Error('Saved view did not match the requested form')
    return view
  }, [client, id, linkedViewId])
  const [linkedView, retryView] = useResource(loadLinkedView)
  const initialView = linkedView.kind === 'ready' && linkedView.value?.value.id === linkedViewId && linkedView.value?.value.formId === id
    ? linkedView.value : undefined
  const candidate = searchParams.get('export')
  const selectedExport = candidate && /^exp_[0-9A-HJKMNP-TV-Z]{26}$/u.test(candidate) ? candidate : undefined
  const responseCandidate = searchParams.get('response')
  const linkedResponseId = responseCandidate && /^sub_[0-9A-HJKMNP-TV-Z]{26}$/u.test(responseCandidate) ? responseCandidate : undefined
  function closeLinkedResponse() {
    if (!linkedResponseId) return
    const query = new URLSearchParams(location.search)
    query.delete('response')
    query.delete('note')
    query.delete('task')
    navigate(pathname + (query.size ? '?' + query : ''), true)
  }
  const batchCandidate = searchParams.get('documentBatch')
  const documentBatch = batchCandidate && /^dbt_[0-9A-HJKMNP-TV-Z]{26}$/u.test(batchCandidate) ? batchCandidate : undefined
  function selectBatch(batchId?: string) {
    if (location.pathname !== pathname) return
    const query = new URLSearchParams(location.search)
    if (batchId) query.set('documentBatch', batchId)
    else query.delete('documentBatch')
    navigate(pathname + (query.size ? '?' + query : ''), true)
  }
  function closeExport() {
    if (!selectedExport) return
    const query = new URLSearchParams(searchParams)
    query.delete('export')
    navigate(pathname + (query.size ? '?' + query : ''), true)
  }
  if (linkedViewId && !initialView) return linkedView.kind === 'error'
    ? <div className="grid justify-items-start gap-3"><RequestError error={linkedView.error} />
      <Button variant="secondary" onClick={retryView}>{t('app.retry')}</Button></div>
    : <p role="status">{t('app.loading')}</p>
  return <Inbox key={`${tenant}/${id}/${linkedViewId ?? ''}`} id={id} initialView={initialView}
    linkedResponseId={linkedResponseId} closeLinkedResponse={closeLinkedResponse} selectedExport={selectedExport} closeExport={closeExport}
    documentBatch={documentBatch} selectBatch={selectBatch} />
}

const workflowStatuses = {
  running: 'workflows.runRunning', waiting: 'workflows.runWaiting', completed: 'workflows.runCompleted',
  cancelled: 'workflows.runCancelled', failed: 'workflows.runFailed',
} as const
const workflowStatusKeys = Object.keys(workflowStatuses) as (keyof typeof workflowStatuses)[]

function Inbox({ id, initialView, linkedResponseId, closeLinkedResponse, selectedExport, closeExport, documentBatch, selectBatch }: {
  readonly id: string
  readonly initialView: Revision<SavedView> | undefined
  readonly linkedResponseId: string | undefined
  readonly closeLinkedResponse: () => void
  readonly selectedExport: string | undefined
  readonly closeExport: () => void
  readonly documentBatch: string | undefined
  readonly selectBatch: (id?: string) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const label = useFieldLabel()
  const canAsk = useTenantPermissions().includes('ai:use')
  const [status, setStatus] = useState(allStatuses)
  const [paymentStatus, setPaymentStatus] = useState<InboxPaymentStatus>()
  const [workflowStatus, setWorkflowStatus] = useState<WorkflowInboxFilter['status']>()
  const [workflowStep, setWorkflowStep] = useState<{ value: string; label: string }>()
  const [chosenColumns, setColumns] = useState<QueryField[] | undefined>(initialView && (initialView.value.query.columns ?? defaultColumns))
  // Kept outside the list query, so finding these columns does not load the list again.
  const automaticColumns = useRef<QueryField[]>(undefined)
  const [loadedColumns, setLoadedColumns] = useState(defaultColumns)
  const columns = chosenColumns ?? loadedColumns
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const [catalog, setCatalog] = useState<Pick<SubmissionsPage, 'fields' | 'form' | 'workflowSteps' | 'hasPayments'>>()
  const canEditResponses = useWorkspacePermission('submissions:edit', catalog?.form.workspaceId)
  const canHideResponses = useWorkspacePermission('submissions:delete', catalog?.form.workspaceId)
  const [removalMessage, setRemovalMessage] = useState('')
  const canComment = useWorkspacePermission('submissions:comment', catalog?.form.workspaceId)
  const [picked, setSelected] = useState<SubmissionListItem>()
  const readLinked = useCallback(async (signal: AbortSignal) => {
    if (!linkedResponseId) return
    const response = await client.submission(linkedResponseId, null, signal)
    if (response.formId !== id) return
    return response
  }, [client, id, linkedResponseId])
  const [linked, retryLinked] = useResource(readLinked)
  const linkedResponse = linkedResponseId && linked.kind === 'ready' && linked.value?.id === linkedResponseId ? linked.value : undefined
  const selected = picked ?? linkedResponse
  const [advanced, setAdvanced] = useState<Cond | undefined>(initialView?.value.query.filter)
  const [sort, setSort] = useState<Query['sort']>(initialView?.value.query.sort)
  const [preset, setPreset] = useState<Revision<SavedView> | undefined>(initialView)
  const [modified, setModified] = useState(false)
  const [baseline, setBaseline] = useState<number>()
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [watchedExports, setWatchedExports] = useState<readonly string[]>([])
  const watchExport = useCallback((id: string) => setWatchedExports(value => value.includes(id) ? value : [...value, id]), [])
  const dismissExport = useCallback((id: string) => setWatchedExports(value => value.filter(previous => previous !== id)), [])
  const establishBaseline = useRef(true)
  const head = useResponseNotices(id, baseline !== undefined)
  const newResponses = baseline === undefined ? 0 : Math.max(0, head - baseline)
  const canShare = useWorkspacePermission('submissions:edit', catalog?.form.workspaceId)
  const canExport = useWorkspacePermission('submissions:export', catalog?.form.workspaceId)
  const canCreateDocumentBatch = useDocumentBatchPermission(catalog?.form.workspaceId)
  const canReadDocuments = useWorkspacePermission('documents:read', catalog?.form.workspaceId)
  const canManageWorkflows = useWorkspacePermission('workflows:manage', catalog?.form.workspaceId)
  const canRegenerateDocuments = useWorkspacePermission('documents:generate', catalog?.form.workspaceId)
  const selection = useAction()
  const loadViews = useCallback((signal: AbortSignal) =>
    collectPages((cursor, pageSignal) => client.savedViews(id, cursor, pageSignal), signal), [client, id])
  const [views, reloadViews] = useResource(loadViews)
  const loadActions = useCallback((signal: AbortSignal) => client.inboxActions(id, signal), [client, id])
  const [pluginActions] = useResource(loadActions)
  const availableActions = pluginActions.kind === 'ready' ? pluginActions.value.items : []
  const singleActions = availableActions.filter(action => action.scope !== 'bulk')
  const bulkActions = availableActions.filter(action => action.scope !== 'single')
  const trigger = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLDivElement>(null)
  const cursor = cursors.at(-1) ?? null
  const filter = useMemo<Cond | undefined>(() => {
    if (status === allStatuses) return advanced
    const quick = { field: 'status', op: 'eq', value: status } as const
    return advanced ? { and: [quick, advanced] } : quick
  }, [advanced, status])
  const query = useMemo<Query>(() => ({ ...(filter && { filter }), ...(sort && { sort }), ...(chosenColumns && { columns: chosenColumns }) }),
    [filter, sort, chosenColumns])
  const workflow = useMemo<WorkflowInboxFilter>(() => ({ ...(workflowStatus && { status: workflowStatus }),
    ...(workflowStep && { step: workflowStep.value }) }), [workflowStatus, workflowStep])
  const hasWorkflowFilter = !!(workflow.status || workflow.step)
  const hasListFilters = hasWorkflowFilter || paymentStatus !== undefined
  const stepOptions = (catalog?.workflowSteps ?? []).map(({ key, name, workflow }) => ({
    value: key, label: (name[locale] ?? name[locale.split('-')[0] ?? 'en'] ?? name.en ?? Object.values(name)[0] ?? key) + ' · ' + workflow,
  })).sort((left, right) => left.label.localeCompare(right.label, locale))
  if (workflowStep && !stepOptions.some(option => option.value === workflowStep.value)) stepOptions.push(workflowStep)
  const activeView = modified ? undefined : preset?.value.id
  const announce = useCallback((page: SubmissionsPage, shown: QueryField[]) => {
    setLoadedColumns(shown)
    setCatalog({ fields: page.fields, form: page.form, ...(page.workflowSteps && { workflowSteps: page.workflowSteps }),
      ...(page.hasPayments !== undefined && { hasPayments: page.hasPayments }) })
    if (establishBaseline.current) {
      establishBaseline.current = false
      setBaseline(page.latestNumber)
      setRefreshing(false)
    }
  }, [])

  function changeQuery() {
    setModified(true)
    setCursors([null])
  }
  function applyStatus(value: string) {
    setStatus(value)
    changeQuery()
  }
  function applyFilter(value: Cond | undefined) {
    setAdvanced(value)
    changeQuery()
  }
  function clearFilter() {
    setStatus(allStatuses)
    setWorkflowStatus(undefined)
    setWorkflowStep(undefined)
    setPaymentStatus(undefined)
    applyFilter(undefined)
  }
  function applyView(next: Revision<SavedView> | undefined) {
    setPreset(next)
    setStatus(allStatuses)
    setPaymentStatus(undefined)
    setAdvanced(next?.value.query.filter)
    setSort(next?.value.query.sort)
    setColumns(next && (next.value.query.columns ?? defaultColumns))
    setCursors([null])
    setModified(false)
  }
  function chooseView(viewId: string | undefined) {
    if (!viewId) { applyView(undefined); return }
    void selection.run(async () => applyView(await client.savedView(id, viewId)))
  }
  function toggleColumn(field: QueryField, checked: boolean) {
    setColumns(checked ? [...columns, field] : columns.filter(item => item !== field))
    changeQuery()
  }
  function open(row: SubmissionListItem, button: HTMLButtonElement) {
    closeLinkedResponse()
    trigger.current = button
    setSelected(row)
  }
  function refreshResponses() {
    establishBaseline.current = true
    // A newer publication can have other fields.
    automaticColumns.current = undefined
    setRefreshing(true)
    setCursors([null])
    setRefreshVersion(current => current + 1)
    heading.current?.focus()
  }

  return <section data-new-responses={newResponses > 0} className="grid min-w-0 content-start gap-5 data-[new-responses=true]:pb-24">
    <header className="grid min-w-0 gap-1">
      <FormCrumbs formId={id} title={catalog?.form.title} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div ref={heading} tabIndex={-1} className={styles.heading}><PageHeading>{t('inbox.title')}</PageHeading></div>
        <div className="flex flex-wrap items-center gap-2">
          {catalog && canAsk && <AskPanel formId={id} workspaceId={catalog.form.workspaceId} />}
          {catalog && canCreateDocumentBatch && filter && !hasListFilters && <DocumentBatchAction formId={id} selection={{ filter }} onRequested={selectBatch} />}
          {catalog && canExport && (!hasListFilters || selectedExport) && <ResponseExports key={selectedExport ?? 'response-exports'} formId={id} columns={columns}
            {...(filter && { filter })} {...(selectedExport && { selectedExport })} onClose={closeExport} onRequested={watchExport} />}
        </div>
      </div>
    </header>
    <FormTabs formId={id} workspaceId={catalog?.form.workspaceId} current="responses" />
    {catalog && canCreateDocumentBatch && documentBatch && <DocumentBatchNotice key={documentBatch} id={documentBatch} formId={id}
      onDismiss={() => selectBatch()} />}
    <div className={`${styles.surface} grid min-w-0 gap-4 p-4 sm:p-5`}>
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap max-sm:[&_[role=combobox]]:px-2! max-sm:[&_[role=combobox]]:gap-1!">
        <div className="min-w-0 sm:w-44">
          <Field label={t('inbox.status')}>{control => <Select triggerProps={control} value={status} onValueChange={applyStatus}
            options={[{ value: allStatuses, label: t('inbox.all') }, ...(catalog?.form.statuses ?? []).map(({ key, label }) => ({
              value: key, label: label[locale] || Object.values(label)[0] || key,
            }))]} />}</Field>
        </div>
        {(catalog?.hasPayments || paymentStatus) && <Field label={t('inbox.paymentStatus')} className="min-w-0 sm:w-48">{control =>
          <Select triggerProps={control} value={paymentStatus ?? 'all'} options={[{ value: 'all', label: t('inbox.all') },
            ...paymentStatuses.map(value => ({ value, label: t(paymentLabels[value]) }))]}
            onValueChange={value => { setPaymentStatus(paymentStatuses.find(status => status === value)); setCursors([null]) }} />
        }</Field>}
        {catalog && canManageWorkflows && <>
          <Field label={t('inbox.workflowStatus')} className="min-w-0 sm:w-44">{control => <Select triggerProps={control}
            value={workflowStatus ?? 'all'} options={[{ value: 'all', label: t('inbox.all') },
              ...workflowStatusKeys.map(value => ({ value, label: t(workflowStatuses[value]) }))]}
            onValueChange={value => { setWorkflowStatus(workflowStatusKeys.find(status => status === value)); setCursors([null]) }} />}</Field>
          {stepOptions.length > 0 && <Field label={t('inbox.waitingWorkflowStep')} className="max-sm:col-span-2 sm:w-56">{control => <Select triggerProps={control}
            value={workflowStep?.value ?? 'all'} options={[{ value: 'all', label: t('inbox.anyWaitingStep') }, ...stepOptions]}
            onValueChange={value => { setWorkflowStep(stepOptions.find(option => option.value === value)); setCursors([null]) }} />}</Field>}
        </>}
        {catalog && views.kind === 'ready' && <SavedViewControls formId={id} query={{ ...query, columns }}
          views={views.value} active={preset} modified={modified} canShare={canShare} disabled={selection.busy}
          onRestoreFocus={() => heading.current?.focus()} onSelect={chooseView} onSaved={view => {
            applyView(view)
            reloadViews()
          }} onDeleted={() => {
            applyView(undefined)
            reloadViews()
            setRemovalMessage(t('inbox.viewDeleted'))
          }} />}
        {catalog && <div className="flex flex-wrap items-center gap-2 max-sm:col-span-2 sm:ms-auto">
          <FilterDialog fields={catalog.fields} filter={advanced} label={label} onApply={applyFilter} />
          <SortMenu fields={catalog.fields} sort={sort} onChange={value => { setSort(value); changeQuery() }} />
          <ColumnMenu fields={catalog.fields} columns={columns} onChange={toggleColumn} />
        </div>}
      </div>
      {views.kind === 'error' && <RequestError error={views.error} />}
      <RequestError error={selection.error} />
      {removalMessage && <p className="m-0 rounded-lg bg-(--wf-color-primary)/5 px-3 py-2 text-sm" role="status">{removalMessage}</p>}
      <ResponsePage key={JSON.stringify([query, workflow, paymentStatus, cursor, activeView, refreshVersion])} id={id} query={query} workflow={workflow}
        paymentStatus={paymentStatus} cursor={cursor} automaticColumns={automaticColumns}
        savedViewId={activeView} onLoaded={announce} onOpen={open} pluginActions={bulkActions} onExportRequested={watchExport} onDocumentBatch={selectBatch}
        onRestoreFocus={() => heading.current?.focus()}
        onPrevious={cursors.length > 1 ? () => setCursors(current => current.slice(0, -1)) : undefined}
        onNext={next => setCursors(current => [...current, next])} onClear={filter || hasListFilters ? clearFilter : undefined} />
    </div>
    <ExportNotices formId={id} exportIds={watchedExports} onDismiss={dismissExport} />
    <NewResponses count={newResponses} refreshing={refreshing} onRefresh={refreshResponses} />
    {linkedResponseId && linked.kind === 'error' && <div className="flex flex-wrap gap-2">
      <RequestError error={linked.error} />
      <Button variant="secondary" onClick={retryLinked}>{t('app.retry')}</Button>
      <Button variant="ghost" onClick={closeLinkedResponse}>{t('inbox.close')}</Button>
    </div>}
    {linkedResponseId && linked.kind === 'ready' && linked.value === undefined && <div className="flex flex-wrap items-center gap-2">
      <p role="status">{t('workflows.linkedResponseUnavailable')}</p>
      <Button variant="ghost" onClick={closeLinkedResponse}>{t('inbox.close')}</Button>
    </div>}
    <SubmissionDrawer item={selected} pluginActions={singleActions} canComment={catalog !== undefined && canComment}
      canManageWorkflows={catalog !== undefined && canManageWorkflows}
      canReadDocuments={catalog !== undefined && canReadDocuments} canRegenerateDocuments={catalog !== undefined && canRegenerateDocuments}
      {...(canEditResponses && catalog && { editableStatuses: catalog.form.statuses })}
      {...(canHideResponses && catalog && selected && { onHidden: () => {
        trigger.current = null
        setSelected(undefined)
        closeLinkedResponse()
        setRefreshVersion(current => current + 1)
        setRemovalMessage(t('inbox.responseHidden', { number: selected.number }))
      } })} onActionApplied={() => setRefreshVersion(current => current + 1)}
      onClose={() => { setSelected(undefined); closeLinkedResponse() }} onRestoreFocus={() => {
      if (trigger.current?.isConnected) trigger.current.focus()
      else heading.current?.focus()
    }} />
  </section>
}

function SortMenu({ fields, sort, onChange }: {
  readonly fields: readonly SubmissionQueryField[]
  readonly sort: Query['sort']
  readonly onChange: (value: Query['sort']) => void
}) {
  const { t } = useMessages()
  const label = useFieldLabel()
  const eligible = fields.filter(def => def.kind !== 'json' && def.kind !== 'tags' && def.kind !== 'textList')
  const current = sort?.[0]
  return <Popover.Root>
    <Popover.Trigger asChild><Button variant="secondary">{t('inbox.sort')}</Button></Popover.Trigger>
    <Popover.Content align="end" className="grid min-w-56 gap-3">
      <Field label={t('inbox.sortField')}>{control => <Select triggerProps={control} value={current?.field ?? '$default'}
        options={[{ value: '$default', label: t('inbox.defaultSort') }, ...eligible.map(def => ({ value: def.field, label: label(def.field, def) }))]}
        onValueChange={value => {
          const field = eligible.find(def => def.field === value)?.field
          onChange(field ? [{ field, dir: current?.dir ?? 'desc' }] : undefined)
        }} />}</Field>
      {current && <Field label={t('inbox.sortOrder')}>{control => <Select triggerProps={control} value={current.dir}
        options={[{ value: 'asc', label: t('inbox.ascending') }, { value: 'desc', label: t('inbox.descending') }]}
        onValueChange={value => onChange([{ field: current.field, dir: value === 'asc' ? 'asc' : 'desc' }, ...(sort?.slice(1) ?? [])])} />}</Field>}
    </Popover.Content>
  </Popover.Root>
}

function ColumnMenu({ fields, columns, onChange }: {
  readonly fields: readonly SubmissionQueryField[]
  readonly columns: readonly QueryField[]
  readonly onChange: (field: QueryField, checked: boolean) => void
}) {
  const { t } = useMessages()
  const label = useFieldLabel()
  return <Popover.Root>
    <Popover.Trigger asChild><Button variant="secondary">{t('inbox.columns')}</Button></Popover.Trigger>
    <Popover.Content align="end" className="grid min-w-56 gap-2">
      {fields.filter(({ field }) => field !== 'number').map(def => (
        <label key={def.field} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-(--wf-color-background)">
          <Checkbox checked={columns.includes(def.field)} onCheckedChange={value => onChange(def.field, value === true)} />
          <span className="wrap-anywhere">{label(def.field, def)}</span>
        </label>
      ))}
    </Popover.Content>
  </Popover.Root>
}

type OpenRow = (item: SubmissionListItem, trigger: HTMLButtonElement) => void

function ResponsePage({ id, query, workflow, paymentStatus, cursor, automaticColumns, savedViewId, onLoaded, onOpen, onPrevious, onNext, onClear, onRestoreFocus, pluginActions, onExportRequested, onDocumentBatch }: {
  readonly id: string
  readonly query: Query
  readonly workflow: WorkflowInboxFilter
  readonly paymentStatus: InboxPaymentStatus | undefined
  readonly cursor: string | null
  readonly savedViewId: string | undefined
  readonly automaticColumns: RefObject<QueryField[] | undefined>
  readonly onLoaded: (page: SubmissionsPage, columns: QueryField[]) => void
  readonly onOpen: OpenRow
  readonly onPrevious: (() => void) | undefined
  readonly onNext: (cursor: string) => void
  readonly onClear: (() => void) | undefined
  readonly onRestoreFocus: () => void
  readonly pluginActions: readonly InboxActionDescriptor[]
  readonly onExportRequested: (id: string) => void
  readonly onDocumentBatch: (id: string) => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const label = useFieldLabel()
  const load = useCallback(async (signal: AbortSignal) => {
    const read = (columns: QueryField[]) => client.submissions(id, { ...query, columns, workflow, includePaymentStatus: true, includeOptions: true,
      ...(paymentStatus && { paymentStatus }) }, cursor, signal, savedViewId)
    const known = query.columns ?? automaticColumns.current
    const page = await read(known ?? defaultColumns)
    if (known || !page.items.length) return { page, columns: known ?? defaultColumns }
    const columns = summaryColumns(page)
    automaticColumns.current = columns
    return { page: columns === defaultColumns ? page : await read(columns), columns }
  }, [client, id, query, workflow, paymentStatus, cursor, savedViewId, automaticColumns])
  const [state, reload] = useResource(load)
  const page = state.kind === 'ready' ? state.value.page : undefined
  const canEdit = useWorkspacePermission('submissions:edit', page?.form.workspaceId)
  const canExport = useWorkspacePermission('submissions:export', page?.form.workspaceId)
  const canCreateDocumentBatch = useDocumentBatchPermission(page?.form.workspaceId)
  const canSelect = canEdit || canExport || canCreateDocumentBatch || pluginActions.length > 0
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set())
  const [applied, setApplied] = useState<SubmissionBulkResult>()
  const [pluginMessage, setPluginMessage] = useState('')
  useEffect(() => { if (state.kind === 'ready') onLoaded(state.value.page, state.value.columns) }, [onLoaded, state])
  const date = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }), [locale])

  function cell(row: SubmissionListItem, field: QueryField) {
    switch (field) {
      case 'number': return <RowLink row={row} open={onOpen} />
      case 'status': return <ResponseStatus status={row.status} statuses={page?.form.statuses ?? []} />
      case 'createdAt':
      case 'updatedAt': return <time dateTime={row[field]}>{date.format(new Date(row[field]))}</time>
      case 'assignee': return row.assigneeId ?? '—'
      case 'tags': return row.tags.join(', ') || '—'
      case 'version': return row.version
      case 'respondentEmail': return row.respondentEmail ?? '—'
      case 'meta.locale': return row.meta.locale ?? '—'
      case 'meta.country': return row.meta.country ?? '—'
      case 'meta.device': return row.meta.device ?? '—'
      case 'meta.source': return row.meta.source ?? '—'
      case 'meta.timeLimit': return row.meta.timeLimit === 'exceeded' ? t('inbox.timeExceeded') : row.meta.timeLimit === 'met' ? t('inbox.timeMet') : '—'
      default: return row.truncatedColumns.includes(field)
        ? <Button variant="ghost" onClick={event => onOpen(row, event.currentTarget)}>{t('inbox.openValue')}</Button>
        : answerText(row.cells[field], page?.fields.find(def => def.field === field), locale)
    }
  }

  function rowCheckbox(row: SubmissionListItem) {
    return <Checkbox aria-label={t('inbox.selectRow', { number: row.number })} checked={checked.has(row.id)}
      onCheckedChange={value => {
        setApplied(undefined)
        setPluginMessage('')
        setChecked(current => {
          const next = new Set(current)
          if (value === true) next.add(row.id)
          else next.delete(row.id)
          return next
        })
      }} />
  }

  const outcome = <>
    {applied && <BulkOutcome result={applied} />}
    {pluginMessage && <p className="m-0 rounded-lg bg-(--wf-color-primary)/5 px-3 py-2 text-sm" role="status">{pluginMessage}</p>}
  </>
  if (state.kind === 'loading') return <>
    {outcome}
    <div role="status" aria-label={t('app.loading')} className="grid gap-3">
      {Array.from({ length: 5 }, (_, index) => <Skeleton className="h-12 w-full rounded-lg" key={index} />)}
    </div>
  </>
  if (state.kind === 'error') return <div className="grid justify-items-start gap-3">
    {outcome}
    <RequestError error={state.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const { page: { items, fields, nextCursor, form, hasPayments }, columns } = state.value
  const selectedIds = items.filter(row => checked.has(row.id)).map(row => row.id)
  const active = ['number' as const, ...columns.filter(field => field !== 'number' && fields.some(def => def.field === field))]
  const tableColumns: TableColumn<SubmissionListItem>[] = active.map(id => ({
    id, header: label(id, fields.find(def => def.field === id)), cell: row => cell(row, id),
    ...(id === 'number' && { rowHeader: true, width: '8rem' }),
    ...(id === 'status' && { width: '9rem' }),
    ...((id === 'createdAt' || id === 'updatedAt') && { width: '12rem' }),
  }))
  if (hasPayments) tableColumns.push({
    id: 'paymentStatus', header: t('inbox.paymentStatus'), cell: row => <PaymentStatusBadge status={row.paymentStatus ?? 'none'} />,
  })
  if (canSelect) tableColumns.unshift({
    id: 'selection', width: '3.25rem', header: <span className="sr-only">{t('inbox.selectResponses')}</span>, cell: rowCheckbox,
  })
  return <>
    {outcome}
    {items.length > 0 ? <>
      {canSelect && <div data-selected={selectedIds.length > 0} className={styles.bulkBar}>
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-sm">
          <Checkbox checked={selectedIds.length === items.length ? true : selectedIds.length > 0 ? 'indeterminate' : false}
            onCheckedChange={value => {
              setApplied(undefined)
              setPluginMessage('')
              setChecked(new Set(value === true ? items.map(row => row.id) : []))
            }} />
          <span>{t('inbox.selectPage')}</span>
        </label>
        {selectedIds.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium" role="status">{t('inbox.selectedCount', { count: selectedIds.length })}</span>
          {canCreateDocumentBatch && <DocumentBatchAction formId={id} selection={{ submissionIds: selectedIds }} onRequested={onDocumentBatch} />}
          {canExport && <ResponseExports formId={id} ids={selectedIds} columns={columns} onRequested={onExportRequested} {...(query.filter && { filter: query.filter })} />}
          {canEdit && <BulkActions form={form} ids={selectedIds} onRestoreFocus={onRestoreFocus} onApplied={result => {
            setApplied(result)
            setChecked(new Set())
            reload()
          }} />}
          <PluginActions actions={pluginActions} mode="bulk" formId={id} ids={selectedIds} onRestoreFocus={onRestoreFocus}
            onApplied={message => {
              setPluginMessage(message)
              setChecked(new Set())
              reload()
            }} />
        </div>}
      </div>}
      <div className="hidden min-w-0 sm:block">
        <Table className={styles.results ?? ''} label={t('inbox.title')} rows={items} columns={tableColumns} getRowKey={row => row.id}
          virtual={{ height: Math.min(544, (items.length + 1) * 52), rowHeight: 52 }} />
      </div>
      <ul className="m-0 grid list-none gap-2 p-0 sm:hidden" aria-label={t('inbox.title')}>
        {items.map(row => <li key={row.id} data-selected={canSelect && checked.has(row.id)}
          className="grid gap-2 rounded-xl border border-(--wf-color-control-border)/70 p-3 data-[selected=true]:border-(--wf-color-primary)/30 data-[selected=true]:bg-(--wf-color-primary)/5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">{canSelect && rowCheckbox(row)}<RowLink row={row} open={onOpen} /></div>
            <ResponseStatus status={row.status} statuses={form.statuses} />
          </div>
          <dl className="m-0 grid gap-1 text-sm">
            {hasPayments && <div className="flex min-w-0 flex-wrap justify-between gap-x-3">
              <dt className="text-(--wf-color-muted)">{t('inbox.paymentStatus')}</dt>
              <dd className="m-0"><PaymentStatusBadge status={row.paymentStatus ?? 'none'} /></dd>
            </div>}
            {active.filter(field => field !== 'number' && field !== 'status').map(field => (
              <div key={field} className="flex min-w-0 flex-wrap justify-between gap-x-3">
                <dt className="text-(--wf-color-muted)">{label(field, fields.find(def => def.field === field))}</dt>
                <dd className="m-0 min-w-0 wrap-anywhere">{cell(row, field)}</dd>
              </div>
            ))}
          </dl>
        </li>)}
      </ul>
    </> : <EmptyState title={t(onClear ? 'inbox.noMatches' : 'inbox.empty')}
      action={onClear && <Button variant="secondary" onClick={onClear}>{t('inbox.clear')}</Button>} />}
    {(onPrevious || nextCursor || items.length > 0) && <footer className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('inbox.pageCount', { count: items.length })}</p>
      {(onPrevious || nextCursor) && <nav className="flex gap-2" aria-label={t('inbox.pages')}>
        <Button variant="secondary" disabled={!onPrevious} onClick={onPrevious}>{t('inbox.previous')}</Button>
        <Button variant="secondary" disabled={!nextCursor} onClick={() => { if (nextCursor) onNext(nextCursor) }}>{t('inbox.next')}</Button>
      </nav>}
    </footer>}
  </>
}

function BulkOutcome({ result }: { readonly result: SubmissionBulkResult }) {
  const { t } = useMessages()
  return <p className="m-0 rounded-lg bg-(--wf-color-primary)/5 px-3 py-2 text-sm" role="status">
    {result.updated > 0 ? t('inbox.bulkUpdated', { count: result.updated, total: result.matched }) : t('inbox.bulkUnchanged')}
  </p>
}

function RowLink({ row, open }: { readonly row: SubmissionListItem; readonly open: OpenRow }) {
  const { t } = useMessages()
  return <Button variant="ghost" className="-ms-3 font-semibold" onClick={event => open(row, event.currentTarget)}>{t('inbox.row', { number: row.number })}</Button>
}
